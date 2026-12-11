import crypto from "node:crypto";
import { getRedis } from "./redis";
import { DEFAULT_UNIFORM_DAY_COLORS, type UniformDayColors } from "./schedule-colors";
import {
  normalizeShiftCode,
  ScheduleMonthRecordSchema,
  ScheduleProfileSchema,
  type ScheduleDayEntry,
  type ScheduleMonthRecord,
  type ShiftCode,
} from "./schedule-schema";
import { SCHEDULE_PROFILE_REDIS_KEY } from "./security";
import { getNowWibIso } from "./timezone";

export const SYNC_SHIFT_CODES = ["P", "S", "M", "L", "C"] as const;
export type SyncShiftCode = (typeof SYNC_SHIFT_CODES)[number];
export type SyncSource = "tanda-dashboard" | "laras-app";

export interface ScheduleSyncSummary {
  P: number;
  S: number;
  M: number;
  L: number;
  C: number;
}

export interface ScheduleSyncPayload {
  month: string; // "YYYY-MM"
  revision: number;
  updatedAtMs: number;
  source: SyncSource;
  days: Record<string, SyncShiftCode>; // key "1".."31" (hanya hari yang terisi)
  summary: ScheduleSyncSummary;
}

export interface ScheduleRevisionMeta {
  month: string;
  revision: number;
  updatedAtMs: number;
  updatedBy: SyncSource;
}

export interface ScheduleSyncRedisClient {
  get<T = unknown>(key: string): Promise<T | null>;
  set(
    key: string,
    value: string,
    opts?: { nx?: boolean; px?: number },
  ): Promise<string | null>;
  incr(key: string): Promise<number>;
  sadd(key: string, ...members: string[]): Promise<number>;
  srem(key: string, ...members: string[]): Promise<number>;
  del(...keys: string[]): Promise<number>;
  eval?<T = unknown>(script: string, keys: string[], args: string[]): Promise<T>;
}

export const SCHEDULE_SYNC_KEYS = {
  profile: SCHEDULE_PROFILE_REDIS_KEY,
  month: (monthYyyyMm: string) => `schedule:month:${monthYyyyMm}`,
  monthsIndex: "schedule:months:index",
  revision: (monthYyyyMm: string) => `schedule:rev:${monthYyyyMm}`,
  meta: (monthYyyyMm: string) => `schedule:meta:${monthYyyyMm}`,
  lock: (monthYyyyMm: string) => `schedule:lock:${monthYyyyMm}`,
} as const;

export const YYYY_MM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const LOCK_TTL_MS = 3000;
const LOCK_MAX_ATTEMPTS = 32;
const LOCK_JITTER_MIN_MS = 40;
const LOCK_JITTER_MAX_MS = 90;

const UNLOCK_LUA_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

const SYNC_SHIFT_SET = new Set<string>(SYNC_SHIFT_CODES);

export class ScheduleSyncValidationError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ScheduleSyncValidationError";
    this.statusCode = statusCode;
  }
}

export class ScheduleLockTimeoutError extends Error {
  constructor(month: string) {
    super(`Gagal memperoleh kunci sinkronisasi jadwal untuk bulan ${month}. Silakan coba lagi.`);
    this.name = "ScheduleLockTimeoutError";
  }
}

export function isValidSyncMonth(month: string): boolean {
  return YYYY_MM_REGEX.test(month);
}

export function getSyncDaysInMonth(monthYyyyMm: string): number {
  const [yearStr, monthStr] = monthYyyyMm.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 30;
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function syncShiftToInternalShift(shift: SyncShiftCode | null): ShiftCode {
  if (shift === null) {
    return "";
  }
  return shift;
}

export function internalShiftToSyncShift(
  shift: ShiftCode | string | null | undefined,
): SyncShiftCode | null {
  const normalized = normalizeShiftCode(shift);
  if (SYNC_SHIFT_SET.has(normalized)) {
    return normalized as SyncShiftCode;
  }
  return null;
}

export function verifySyncSecretValue(
  providedSecret: string | null | undefined,
  expectedSecret?: string | null,
): { ok: true } | { ok: false; status: 503 | 401; error: "sync_not_configured" | "unauthorized" } {
  const expected = (
    expectedSecret !== undefined ? expectedSecret : process.env.LARAS_SYNC_SECRET
  )?.trim();

  if (!expected) {
    return { ok: false, status: 503, error: "sync_not_configured" };
  }

  if (typeof providedSecret !== "string") {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  const provided = providedSecret.trim();
  if (!provided) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  const expectedBuffer = Buffer.from(expected, "utf8");
  const providedBuffer = Buffer.from(provided, "utf8");

  if (expectedBuffer.length !== providedBuffer.length) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  if (!crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    return { ok: false, status: 401, error: "unauthorized" };
  }

  return { ok: true };
}

export function verifySyncSecret(
  request: Request,
  expectedSecret?: string | null,
): { ok: true } | { ok: false; status: 503 | 401; error: "sync_not_configured" | "unauthorized" } {
  return verifySyncSecretValue(request.headers.get("x-sync-secret"), expectedSecret);
}

function parseStoredJson<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  if (typeof raw === "object") {
    return raw as T;
  }
  return null;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomJitterMs(): number {
  const span = LOCK_JITTER_MAX_MS - LOCK_JITTER_MIN_MS + 1;
  return LOCK_JITTER_MIN_MS + Math.floor(Math.random() * span);
}

function resolveRedisClient(redis?: ScheduleSyncRedisClient): ScheduleSyncRedisClient {
  return redis ?? (getRedis() as unknown as ScheduleSyncRedisClient);
}

async function releaseMonthLock(
  redis: ScheduleSyncRedisClient,
  lockKey: string,
  lockToken: string,
): Promise<void> {
  try {
    if (typeof redis.eval === "function") {
      await redis.eval(UNLOCK_LUA_SCRIPT, [lockKey], [lockToken]);
      return;
    }
    const current = await redis.get<string>(lockKey);
    if (current === lockToken) {
      await redis.del(lockKey);
    }
  } catch {
    // Lock memiliki TTL singkat (3 detik), jadi kegagalan release tidak akan memicu deadlock.
  }
}

export async function withScheduleMonthLock<T>(
  monthYyyyMm: string,
  task: () => Promise<T>,
  redisClient?: ScheduleSyncRedisClient,
): Promise<T> {
  if (!isValidSyncMonth(monthYyyyMm)) {
    throw new ScheduleSyncValidationError("Format bulan harus YYYY-MM.");
  }

  const redis = resolveRedisClient(redisClient);
  const lockKey = SCHEDULE_SYNC_KEYS.lock(monthYyyyMm);
  const lockToken = crypto.randomUUID();
  let acquired = false;

  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt += 1) {
    const result = await redis.set(lockKey, lockToken, {
      nx: true,
      px: LOCK_TTL_MS,
    });

    if (result === "OK") {
      acquired = true;
      break;
    }

    await sleepMs(randomJitterMs());
  }

  if (!acquired) {
    throw new ScheduleLockTimeoutError(monthYyyyMm);
  }

  try {
    return await task();
  } finally {
    await releaseMonthLock(redis, lockKey, lockToken);
  }
}

export function buildEmptyMonthRecord(
  monthYyyyMm: string,
  defaultUniformDayColors: UniformDayColors = DEFAULT_UNIFORM_DAY_COLORS,
): ScheduleMonthRecord {
  const daysInMonth = getSyncDaysInMonth(monthYyyyMm);
  const days: ScheduleDayEntry[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dayStr = String(day).padStart(2, "0");
    days.push({
      day,
      dateWib: `${monthYyyyMm}-${dayStr}`,
      shift: "",
      extraRole: null,
      extraRoleColor: "none",
      customColor: null,
      confidence: "high",
      hasHandwrittenRevision: false,
      note: null,
    });
  }
  return {
    month: monthYyyyMm,
    days,
    legend: [],
    reportedOffTotal: null,
    warnings: [],
    uniformDayColors: defaultUniformDayColors,
    exportPreferences: {
      colorMode: "original",
      showExtraRole: true,
      format: "landscape",
    },
    updatedAt: "",
    updatedBy: "admin",
  };
}

export function ensureFullMonthDays(
  monthYyyyMm: string,
  inputDays: ScheduleDayEntry[],
): ScheduleDayEntry[] {
  const daysInMonth = getSyncDaysInMonth(monthYyyyMm);
  const byDay = new Map<number, ScheduleDayEntry>();
  for (const item of inputDays) {
    if (item.day >= 1 && item.day <= daysInMonth) {
      byDay.set(item.day, item);
    }
  }

  const normalized: ScheduleDayEntry[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dayStr = String(day).padStart(2, "0");
    const dateWib = `${monthYyyyMm}-${dayStr}`;
    const existing = byDay.get(day);
    if (existing) {
      normalized.push({
        ...existing,
        day,
        dateWib,
      });
    } else {
      normalized.push({
        day,
        dateWib,
        shift: "",
        extraRole: null,
        extraRoleColor: "none",
        customColor: null,
        confidence: "high",
        hasHandwrittenRevision: false,
        note: null,
      });
    }
  }
  return normalized;
}

export function computeSyncDaysAndSummary(days: ScheduleDayEntry[]): {
  days: Record<string, SyncShiftCode>;
  summary: ScheduleSyncSummary;
} {
  const syncDays: Record<string, SyncShiftCode> = {};
  const summary: ScheduleSyncSummary = { P: 0, S: 0, M: 0, L: 0, C: 0 };

  for (const entry of days) {
    const code = internalShiftToSyncShift(entry.shift);
    if (code) {
      syncDays[String(entry.day)] = code;
      summary[code] += 1;
    }
  }

  return { days: syncDays, summary };
}

export function recordToSyncPayload(
  record: ScheduleMonthRecord,
  meta: {
    revision: number;
    updatedAtMs: number;
    source: SyncSource;
  },
): ScheduleSyncPayload {
  const { days, summary } = computeSyncDaysAndSummary(record.days);
  return {
    month: record.month,
    revision: Math.max(0, Math.trunc(meta.revision)),
    updatedAtMs: Math.max(0, Math.trunc(meta.updatedAtMs)),
    source: meta.source,
    days,
    summary,
  };
}

export function buildEmptySyncPayload(
  month: string,
  meta: {
    revision: number;
    updatedAtMs: number;
    source: SyncSource;
  },
): ScheduleSyncPayload {
  return {
    month,
    revision: Math.max(0, Math.trunc(meta.revision)),
    updatedAtMs: Math.max(0, Math.trunc(meta.updatedAtMs)),
    source: meta.source,
    days: {},
    summary: { P: 0, S: 0, M: 0, L: 0, C: 0 },
  };
}

/**
 * Hanya 1 command Redis GET — dipakai oleh ?metaOnly=1 untuk polling ringan di /jadwal.
 */
export async function getScheduleRevisionMeta(
  monthYyyyMm: string,
  redisClient?: ScheduleSyncRedisClient,
): Promise<ScheduleRevisionMeta> {
  if (!isValidSyncMonth(monthYyyyMm)) {
    throw new ScheduleSyncValidationError("Format bulan harus YYYY-MM.");
  }

  const redis = resolveRedisClient(redisClient);
  const raw = await redis.get<unknown>(SCHEDULE_SYNC_KEYS.meta(monthYyyyMm));
  const parsed = parseStoredJson<{
    revision?: unknown;
    updatedAtMs?: unknown;
    updatedBy?: unknown;
  }>(raw);

  const revision =
    typeof parsed?.revision === "number" && Number.isFinite(parsed.revision) && parsed.revision >= 0
      ? Math.trunc(parsed.revision)
      : 0;
  const updatedAtMs =
    typeof parsed?.updatedAtMs === "number" &&
    Number.isFinite(parsed.updatedAtMs) &&
    parsed.updatedAtMs >= 0
      ? Math.trunc(parsed.updatedAtMs)
      : 0;
  const updatedBy: SyncSource =
    parsed?.updatedBy === "laras-app" ? "laras-app" : "tanda-dashboard";

  return {
    month: monthYyyyMm,
    revision,
    updatedAtMs,
    updatedBy,
  };
}

/**
 * Atomik menaikkan revision counter bulan (via INCR) dan mencatat metadata updatedAtMs + updatedBy.
 * Harus dipanggil di dalam `withScheduleMonthLock` untuk menjaga konsistensi lintas penulis.
 */
export async function bumpScheduleMonthRevision(
  monthYyyyMm: string,
  source: SyncSource,
  redisClient?: ScheduleSyncRedisClient,
  nowMs?: number,
): Promise<ScheduleRevisionMeta> {
  const redis = resolveRedisClient(redisClient);
  const revision = await redis.incr(SCHEDULE_SYNC_KEYS.revision(monthYyyyMm));
  const updatedAtMs = typeof nowMs === "number" ? Math.trunc(nowMs) : Date.now();
  const meta: ScheduleRevisionMeta = {
    month: monthYyyyMm,
    revision,
    updatedAtMs,
    updatedBy: source,
  };
  await redis.set(
    SCHEDULE_SYNC_KEYS.meta(monthYyyyMm),
    JSON.stringify({
      revision: meta.revision,
      updatedAtMs: meta.updatedAtMs,
      updatedBy: meta.updatedBy,
    }),
  );
  return meta;
}

export async function buildSyncPayload(
  monthYyyyMm: string,
  redisClient?: ScheduleSyncRedisClient,
): Promise<ScheduleSyncPayload> {
  if (!isValidSyncMonth(monthYyyyMm)) {
    throw new ScheduleSyncValidationError("Format bulan harus YYYY-MM.");
  }

  const redis = resolveRedisClient(redisClient);
  const [rawMonth, meta] = await Promise.all([
    redis.get<unknown>(SCHEDULE_SYNC_KEYS.month(monthYyyyMm)),
    getScheduleRevisionMeta(monthYyyyMm, redis),
  ]);

  const parsedJson = parseStoredJson<unknown>(rawMonth);
  if (parsedJson) {
    const validated = ScheduleMonthRecordSchema.safeParse(parsedJson);
    if (validated.success) {
      const record = validated.data;
      const fallbackUpdatedAtMs = record.updatedAt
        ? Math.max(0, Date.parse(record.updatedAt) || 0)
        : 0;
      return recordToSyncPayload(record, {
        revision: meta.revision,
        updatedAtMs: meta.updatedAtMs > 0 ? meta.updatedAtMs : fallbackUpdatedAtMs,
        source:
          meta.revision > 0
            ? meta.updatedBy
            : record.updatedBy === "laras-app"
              ? "laras-app"
              : "tanda-dashboard",
      });
    }
  }

  return buildEmptySyncPayload(monthYyyyMm, {
    revision: meta.revision,
    updatedAtMs: meta.updatedAtMs,
    source: meta.updatedBy,
  });
}

async function resolveDefaultUniformColors(
  redis: ScheduleSyncRedisClient,
): Promise<UniformDayColors> {
  const rawProfile = await redis.get<unknown>(SCHEDULE_SYNC_KEYS.profile);
  const parsed = parseStoredJson<unknown>(rawProfile);
  const validated = ScheduleProfileSchema.safeParse(parsed ?? {});
  if (validated.success && validated.data.uniformDayColors) {
    return validated.data.uniformDayColors;
  }
  return DEFAULT_UNIFORM_DAY_COLORS;
}

export interface PatchScheduleDayAtomicInput {
  month: string;
  day: number;
  shift: SyncShiftCode | null;
  source: SyncSource;
  actorName?: string;
}

export interface PatchScheduleDayAtomicResult {
  record: ScheduleMonthRecord;
  payload: ScheduleSyncPayload;
}

/**
 * Atomic Single-Day Shift Patch:
 * Mengunci bulan target di Upstash Redis, membaca JSON bulan saat ini (atau inisialisasi kerangka valid
 * bila belum ada), memperbarui HANYA 1 tanggal tanpa menyentuh tanggal lain maupun warna seragam,
 * menaikkan monotonic revision via INCR, dan menulis kembali secara serial.
 */
export async function patchScheduleDayAtomic(
  input: PatchScheduleDayAtomicInput,
  deps?: {
    redis?: ScheduleSyncRedisClient;
    nowIso?: () => string;
    nowMs?: () => number;
  },
): Promise<PatchScheduleDayAtomicResult> {
  const month = typeof input.month === "string" ? input.month.trim() : "";
  if (!isValidSyncMonth(month)) {
    throw new ScheduleSyncValidationError("Format bulan harus YYYY-MM.");
  }

  const maxDay = getSyncDaysInMonth(month);
  if (!Number.isInteger(input.day) || input.day < 1 || input.day > maxDay) {
    throw new ScheduleSyncValidationError(
      `Tanggal harus berupa angka bulat antara 1 sampai ${maxDay} untuk bulan ${month}.`,
    );
  }

  if (input.shift !== null && !SYNC_SHIFT_SET.has(input.shift)) {
    throw new ScheduleSyncValidationError(
      "Kode shift hanya boleh salah satu dari P, S, M, L, C, atau null.",
    );
  }

  if (input.source !== "tanda-dashboard" && input.source !== "laras-app") {
    throw new ScheduleSyncValidationError("Sumber sinkronisasi tidak valid.");
  }

  const redis = resolveRedisClient(deps?.redis);

  return withScheduleMonthLock(
    month,
    async () => {
      const rawMonth = await redis.get<unknown>(SCHEDULE_SYNC_KEYS.month(month));
      const parsedJson = parseStoredJson<unknown>(rawMonth);
      let baseRecord: ScheduleMonthRecord;

      if (parsedJson) {
        const validated = ScheduleMonthRecordSchema.safeParse(parsedJson);
        if (validated.success) {
          const fallbackColors = validated.data.uniformDayColors
            ? validated.data.uniformDayColors
            : await resolveDefaultUniformColors(redis);
          baseRecord = {
            ...validated.data,
            uniformDayColors: fallbackColors,
          };
        } else {
          const defaultColors = await resolveDefaultUniformColors(redis);
          baseRecord = buildEmptyMonthRecord(month, defaultColors);
        }
      } else {
        const defaultColors = await resolveDefaultUniformColors(redis);
        baseRecord = buildEmptyMonthRecord(month, defaultColors);
      }

      const fullDays = ensureFullMonthDays(month, baseRecord.days);
      const internalShift = syncShiftToInternalShift(input.shift);
      const updatedDays = fullDays.map((entry) =>
        entry.day === input.day
          ? {
              ...entry,
              shift: internalShift,
              confidence: "high" as const,
              hasHandwrittenRevision: false,
            }
          : entry,
      );

      const updatedAtIso = deps?.nowIso ? deps.nowIso() : getNowWibIso();
      const nextRecord: ScheduleMonthRecord = {
        ...baseRecord,
        month,
        days: updatedDays,
        updatedAt: updatedAtIso,
        updatedBy: input.source === "laras-app" ? "laras-app" : "partner",
      };

      const meta = await bumpScheduleMonthRevision(
        month,
        input.source,
        redis,
        deps?.nowMs ? deps.nowMs() : undefined,
      );

      await Promise.all([
        redis.set(SCHEDULE_SYNC_KEYS.month(month), JSON.stringify(nextRecord)),
        redis.sadd(SCHEDULE_SYNC_KEYS.monthsIndex, month),
      ]);

      const payload = recordToSyncPayload(nextRecord, {
        revision: meta.revision,
        updatedAtMs: meta.updatedAtMs,
        source: input.source,
      });

      return {
        record: nextRecord,
        payload,
      };
    },
    redis,
  );
}
