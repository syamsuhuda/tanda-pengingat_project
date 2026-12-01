import { getRedis } from "./redis";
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
import { SCHEDULE_PROFILE_REDIS_KEY } from "./security";
import { appendActivityLog, syncScheduleOffDaysToAttendance } from "./store";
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

export function buildEmptyScheduleMonth(monthYyyyMm: string): ScheduleMonthRecord {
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
    syncedOffDates: [],
    syncEnabled: true,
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
    nip: "",
    unitName: "",
    tokenVersion: 1,
    shiftTimes: DEFAULT_SHIFT_TIMES,
  };
}

export async function saveScheduleProfile(
  input: ScheduleProfileUpdateInput,
): Promise<ScheduleProfile> {
  const current = await getScheduleProfile();
  const nextVersion = input.rotateToken ? current.tokenVersion + 1 : current.tokenVersion;

  const cleanAliases = Array.from(
    new Set(input.aliases.map((item) => item.trim()).filter((item) => item.length > 0)),
  );

  const nextProfile: ScheduleProfile = {
    fullName: input.fullName.trim(),
    aliases: cleanAliases,
    nip: input.nip.trim(),
    unitName: input.unitName.trim(),
    tokenVersion: Math.max(1, nextVersion),
    shiftTimes: input.shiftTimes,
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
  const raw = await redis.get<unknown>(SCHEDULE_KEYS.month(monthYyyyMm));
  const parsedJson = parseStored<unknown>(raw);
  if (parsedJson) {
    const validated = ScheduleMonthRecordSchema.safeParse(parsedJson);
    if (validated.success) {
      return { record: validated.data, exists: true };
    }
  }
  return {
    record: buildEmptyScheduleMonth(monthYyyyMm),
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
}): Promise<{
  record: ScheduleMonthRecord;
  syncedCount: number;
  removedCount: number;
}> {
  const { input, updatedBy } = params;
  const existing = await getScheduleMonth(input.month);
  const prevSyncedOffDates = existing.exists ? existing.record.syncedOffDates : [];
  const normalizedDays = normalizeDaysForMonth(input.month, input.days);

  let nextSyncedOffDates = prevSyncedOffDates;
  let removedCount = 0;

  if (input.syncHolidays) {
    const nextOffDates = normalizedDays
      .filter((d) => d.shift === "L" || d.shift === "C")
      .map((d) => d.dateWib);

    const syncResult = await syncScheduleOffDaysToAttendance({
      prevSyncedOffDates,
      nextOffDates,
    });
    nextSyncedOffDates = syncResult.syncedDates;
    removedCount = syncResult.removedCount;
  }

  const record: ScheduleMonthRecord = {
    month: input.month,
    days: normalizedDays,
    legend: input.legend ?? [],
    reportedOffTotal: input.reportedOffTotal ?? null,
    warnings: input.warnings ?? [],
    syncedOffDates: nextSyncedOffDates,
    syncEnabled: input.syncHolidays,
    exportPreferences: input.exportPreferences ?? existing.record.exportPreferences,
    updatedAt: getNowWibIso(),
    updatedBy,
  };

  const redis = getRedis();
  await Promise.all([
    redis.set(SCHEDULE_KEYS.month(input.month), JSON.stringify(record)),
    redis.sadd(SCHEDULE_KEYS.monthsIndex, input.month),
  ]);

  const monthLabel = formatMonthIndonesian(input.month);
  const summary = input.syncHolidays
    ? `Jadwal dinas ${monthLabel} disimpan (${nextSyncedOffDates.length} hari libur shift disinkronkan ke Kontrol Absen).`
    : `Jadwal dinas ${monthLabel} disimpan.`;

  await appendActivityLog({
    type: input.syncHolidays ? "off_days_updated" : "schedule_updated",
    summary,
    result: "success",
  });

  return {
    record,
    syncedCount: input.syncHolidays ? nextSyncedOffDates.length : 0,
    removedCount,
  };
}
