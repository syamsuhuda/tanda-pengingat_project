import { getRedis } from "./redis";
import { DEFAULT_UNIFORM_DAY_COLORS, type UniformDayColors } from "./schedule-colors";
import {
  DEFAULT_SHIFT_TIMES,
  ScheduleMonthRecordSchema,
  ScheduleProfileSchema,
  type SaveScheduleRequest,
  type ScheduleDayEntry,
  type ScheduleMonthRecord,
  type ScheduleProfile,
  type ScheduleProfileUpdateInput,
} from "./schedule-schema";
import {
  buildEmptySyncPayload,
  bumpScheduleMonthRevision,
  recordToSyncPayload,
  withScheduleMonthLock,
  type ScheduleSyncPayload,
} from "./scheduleSync";
import { SCHEDULE_PROFILE_REDIS_KEY } from "./security";
import { appendActivityLog } from "./store";
import { getNowWibIso } from "./timezone";

const SCHEDULE_KEYS = {
  profile: SCHEDULE_PROFILE_REDIS_KEY,
  month: (monthYyyyMm: string) => `schedule:month:${monthYyyyMm}`,
  monthsIndex: "schedule:months:index",
} as const;

export const INDONESIAN_MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

export function getDaysInYyyyMm(monthYyyyMm: string): number {
  const [yearStr, monthStr] = monthYyyyMm.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 30;
  }
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatMonthIndonesian(monthYyyyMm: string): string {
  const [yearStr, monthStr] = monthYyyyMm.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const name = INDONESIAN_MONTH_NAMES[month - 1] ?? monthStr;
  return `${name} ${year}`;
}

export function buildEmptyScheduleMonth(
  monthYyyyMm: string,
  defaultUniformDayColors: UniformDayColors = DEFAULT_UNIFORM_DAY_COLORS,
): ScheduleMonthRecord {
  const daysInMonth = getDaysInYyyyMm(monthYyyyMm);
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

function parseStored<T>(raw: unknown): T | null {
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

export async function getScheduleProfile(): Promise<ScheduleProfile> {
  const redis = getRedis();
  const raw = await redis.get<unknown>(SCHEDULE_KEYS.profile);
  const parsedJson = parseStored<unknown>(raw);
  const validated = ScheduleProfileSchema.safeParse(parsedJson ?? {});
  if (validated.success) {
    return validated.data;
  }
  return {
    fullName: "",
    aliases: [],
    rowNumber: null,
    nip: "",
    unitName: "",
    tokenVersion: 1,
    shiftTimes: DEFAULT_SHIFT_TIMES,
    uniformDayColors: DEFAULT_UNIFORM_DAY_COLORS,
  };
}

function normalizeAliasesList(rawAliases: string[]): string[] {
  const seenLower = new Set<string>();
  const result: string[] = [];
  for (const raw of rawAliases) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seenLower.has(key)) {
        seenLower.add(key);
        result.push(trimmed);
      }
    }
  }
  return result.slice(0, 15);
}

export async function saveScheduleProfile(
  input: ScheduleProfileUpdateInput,
): Promise<ScheduleProfile> {
  const current = await getScheduleProfile();
  const nextVersion = input.rotateToken ? current.tokenVersion + 1 : current.tokenVersion;

  const cleanAliases = normalizeAliasesList(input.aliases);

  const nextProfile: ScheduleProfile = {
    fullName: input.fullName.trim(),
    aliases: cleanAliases,
    rowNumber: input.rowNumber ?? null,
    nip: input.nip.trim(),
    unitName: input.unitName.trim(),
    tokenVersion: Math.max(1, nextVersion),
    shiftTimes: input.shiftTimes,
    uniformDayColors: input.uniformDayColors ?? current.uniformDayColors ?? DEFAULT_UNIFORM_DAY_COLORS,
  };

  const redis = getRedis();
  await redis.set(SCHEDULE_KEYS.profile, JSON.stringify(nextProfile));

  await appendActivityLog({
    type: "schedule_updated",
    summary: input.rotateToken
      ? `Profil jadwal dinas diperbarui & link akses di-reset (v${nextProfile.tokenVersion}).`
      : `Profil jadwal dinas diperbarui (${nextProfile.fullName}).`,
    result: "success",
  });

  return nextProfile;
}

export async function getScheduleMonth(
  monthYyyyMm: string,
): Promise<{ record: ScheduleMonthRecord; exists: boolean }> {
  const redis = getRedis();
  const [raw, profile] = await Promise.all([
    redis.get<unknown>(SCHEDULE_KEYS.month(monthYyyyMm)),
    getScheduleProfile(),
  ]);
  const fallbackColors = profile.uniformDayColors ?? DEFAULT_UNIFORM_DAY_COLORS;
  const parsedJson = parseStored<unknown>(raw);
  if (parsedJson) {
    const validated = ScheduleMonthRecordSchema.safeParse(parsedJson);
    if (validated.success) {
      return {
        record: {
          ...validated.data,
          uniformDayColors: validated.data.uniformDayColors ?? fallbackColors,
        },
        exists: true,
      };
    }
  }
  return {
    record: buildEmptyScheduleMonth(monthYyyyMm, fallbackColors),
    exists: false,
  };
}

export async function listSavedScheduleMonths(): Promise<string[]> {
  const redis = getRedis();
  const members = await redis.smembers<string[]>(SCHEDULE_KEYS.monthsIndex);
  if (!Array.isArray(members)) return [];
  return members
    .filter((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
    .sort((a, b) => b.localeCompare(a));
}

export function normalizeDaysForMonth(
  monthYyyyMm: string,
  inputDays: ScheduleDayEntry[],
): ScheduleDayEntry[] {
  const daysInMonth = getDaysInYyyyMm(monthYyyyMm);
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

export async function saveScheduleMonth(params: {
  input: SaveScheduleRequest;
  updatedBy: "admin" | "partner";
}): Promise<
  | { conflict: true; serverRecord: ScheduleMonthRecord }
  | { conflict: false; record: ScheduleMonthRecord; syncPayload: ScheduleSyncPayload }
> {
  const { input, updatedBy } = params;

  const lockResult = await withScheduleMonthLock(input.month, async () => {
    const [existing, profile] = await Promise.all([
      getScheduleMonth(input.month),
      getScheduleProfile(),
    ]);

    if (
      input.expectedUpdatedAt !== undefined &&
      !input.forceOverwrite &&
      existing.record.updatedAt !== input.expectedUpdatedAt
    ) {
      return {
        conflict: true as const,
        serverRecord: existing.record,
      };
    }

    const normalizedDays = normalizeDaysForMonth(input.month, input.days);
    const resolvedUniformColors =
      input.uniformDayColors ??
      existing.record.uniformDayColors ??
      profile.uniformDayColors ??
      DEFAULT_UNIFORM_DAY_COLORS;

    const record: ScheduleMonthRecord = {
      month: input.month,
      days: normalizedDays,
      legend: input.legend ?? [],
      reportedOffTotal: input.reportedOffTotal ?? null,
      warnings: input.warnings ?? [],
      uniformDayColors: resolvedUniformColors,
      exportPreferences: input.exportPreferences ?? existing.record.exportPreferences,
      updatedAt: getNowWibIso(),
      updatedBy,
    };

    const redis = getRedis();
    const meta = await bumpScheduleMonthRevision(input.month, "tanda-dashboard");
    const writes: Array<Promise<unknown>> = [
      redis.set(SCHEDULE_KEYS.month(input.month), JSON.stringify(record)),
      redis.sadd(SCHEDULE_KEYS.monthsIndex, input.month),
    ];

    // Simpan juga warna seragam ke profil sebagai default bulan berikutnya
    if (input.uniformDayColors) {
      const updatedProfile: ScheduleProfile = {
        ...profile,
        uniformDayColors: resolvedUniformColors,
      };
      writes.push(redis.set(SCHEDULE_KEYS.profile, JSON.stringify(updatedProfile)));
    }

    await Promise.all(writes);

    const syncPayload = recordToSyncPayload(record, {
      revision: meta.revision,
      updatedAtMs: meta.updatedAtMs,
      source: "tanda-dashboard",
    });

    return { conflict: false as const, record, syncPayload };
  });

  if (lockResult.conflict) {
    return lockResult;
  }

  const monthLabel = formatMonthIndonesian(input.month);
  await appendActivityLog({
    type: "schedule_updated",
    summary: `Jadwal dinas ${monthLabel} disimpan.`,
    result: "success",
  });

  return lockResult;
}

export async function deleteScheduleMonth(monthYyyyMm: string): Promise<{
  deletedMonth: string;
  savedMonths: string[];
  syncPayload: ScheduleSyncPayload;
}> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthYyyyMm)) {
    throw new Error("Format bulan harus YYYY-MM.");
  }

  const syncPayload = await withScheduleMonthLock(monthYyyyMm, async () => {
    const redis = getRedis();
    await Promise.all([
      redis.del(SCHEDULE_KEYS.month(monthYyyyMm)),
      redis.srem(SCHEDULE_KEYS.monthsIndex, monthYyyyMm),
    ]);
    const meta = await bumpScheduleMonthRevision(monthYyyyMm, "tanda-dashboard");
    return buildEmptySyncPayload(monthYyyyMm, {
      revision: meta.revision,
      updatedAtMs: meta.updatedAtMs,
      source: "tanda-dashboard",
    });
  });

  const monthLabel = formatMonthIndonesian(monthYyyyMm);
  await appendActivityLog({
    type: "schedule_updated",
    summary: `Jadwal dinas ${monthLabel} dihapus.`,
    result: "success",
  });

  const savedMonths = await listSavedScheduleMonths();
  return {
    deletedMonth: monthYyyyMm,
    savedMonths,
    syncPayload,
  };
}
