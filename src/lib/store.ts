import crypto from "node:crypto";
import { getEnv } from "./env";
import { getRedis } from "./redis";
import {
  generateVerificationToken,
  hashPinScrypt,
  hashPurposeToken,
  resolveConfirmationSource,
  sanitizeSenderDisplayName,
  SESSION_VERSION_REDIS_KEY,
  verifyPin,
  verifyPinScrypt,
  verifyPurposeToken,
} from "./security";
import { sanitizeHealthErrorMessage } from "./bot-health";
import {
  formatIsoToWibTime,
  formatWeeklyOffDaysSummary,
  getNowWibIso,
  getNowWibTimeLabel,
  getTodayWibDate,
  getWibDayOfWeekFromYmd,
  isValidHmTime,
  isValidYmdDate,
  normalizeWeeklyOffDays,
  resolveDateOffStatus,
} from "./timezone";
import { isValidIndonesianPhone, normalizeIndonesianPhone } from "./whatsapp";
import type {
  ActivePinConfig,
  ActiveRecipientConfig,
  ActiveSenderConfig,
  ActivityLogEntry,
  ActivityLogResult,
  ActivityLogType,
  AttendanceIcsConfig,
  AttendanceScheduleConfig,
  AttendanceStage,
  AttendanceStatusRecord,
  BotHealthErrorRecord,
  BotPauseConfig,
  ConfirmedBy,
  CronHealthSummary,
  CronPingRecord,
  CustomMessageConfig,
  CustomMessageScope,
  FriendContact,
  IcsAlarmBeforeMinutes,
  IcsDurationMinutes,
  IcsStartOffsetMinutes,
  MonthlyAttendanceDayItem,
  MonthlyAttendanceHistoryData,
  MonthlyAttendanceHistoryEntry,
  NotificationChannel,
  OffDayEntry,
  OtpPurpose,
  ResetOtpRecord,
  ScheduleStageConfig,
  TodayOffDayStatus,
  VerificationTicketRecord,
} from "./types";

export const ATTENDANCE_STATUS_TTL_SECONDS = 172_800; // 48 jam
export const ATTENDANCE_HISTORY_TTL_SECONDS = 400 * 86_400; // 400 hari
export const ATTENDANCE_SENT_TTL_SECONDS = 86_400; // 24 jam
export const AUTH_RATELIMIT_TTL_SECONDS = 900; // 15 menit
export const AUTH_RATELIMIT_MAX_ATTEMPTS = 5;
export const AUTH_OTP_TTL_SECONDS = 600; // 10 menit
export const AUTH_OTP_MAX_ATTEMPTS = 5;
export const AUTH_TICKET_TTL_SECONDS = 300; // 5 menit
export const AUTH_OTP_COOLDOWN_SECONDS = 60;
export const AUTH_OTP_RATELIMIT_TTL_SECONDS = 900; // 15 menit
export const AUTH_OTP_RATELIMIT_MAX_REQUESTS = 3;
export const ACTIVITY_LOG_MAX_ENTRIES = 30;

const REDIS_KEYS = {
  attendanceStatus: (dateWib: string) => `absen:status:${dateWib}`,
  attendanceHistoryMonth: (monthYyyyMm: string) => `attendance:history:${monthYyyyMm}`,
  attendanceTrackingStart: "attendance:meta:tracking_start_date",
  attendanceSent: (dateWib: string, stage: AttendanceStage) => `absen:sent:${dateWib}:${stage}`,
  attendanceProcessing: (dateWib: string, stage: AttendanceStage) =>
    `absen:processing:${dateWib}:${stage}`,
  botPaused: "bot:config:paused",
  waPartnerBotEnabled: "wa:partner_bot_enabled",
  botRecipient: "bot:config:recipient",
  botSender: "bot:config:sender",
  botCustomMessage: "bot:config:custom_message",
  botOffDays: "bot:config:off_days",
  botWeeklyOffDays: "bot:config:weekly_off_days",
  botActiveOverrides: "bot:config:active_overrides",
  botSchedule: "bot:config:schedule",
  botIcs: "bot:config:ics",
  dashboardVersion: "bot:meta:version",
  lastCronPing: "bot:meta:last_cron_ping",
  botHealthLastError: "bot:health:last_error",
  botHealthLastVerified: "bot:health:last_verified",
  friendContacts: "contacts:friends",
  activityLogs: "logs:activity",
  authPinConfig: "auth:config:pin",
  authSessionVersion: SESSION_VERSION_REDIS_KEY,
  authPurposeOtp: (purpose: OtpPurpose) => `auth:otp:${purpose}`,
  authPurposeTicket: (purpose: OtpPurpose) => `auth:ticket:${purpose}`,
  authPurposeCooldown: (purpose: OtpPurpose) => `auth:otp:cooldown:${purpose}`,
  authPurposeRateLimit: (purpose: OtpPurpose, ipHash: string) =>
    `auth:otp:ratelimit:${purpose}:${ipHash}`,
  authRateLimit: (ipHash: string) => `auth:ratelimit:${ipHash}`,
} as const;

// Upstash REST SDK dapat mengembalikan JSON dalam bentuk object ter-parse atau string mentah.
function parseStoredJson<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) {
    return null;
  }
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

export async function getAttendanceStatus(dateWib: string): Promise<AttendanceStatusRecord | null> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.attendanceStatus(dateWib));
  const parsed = parseStoredJson<AttendanceStatusRecord>(raw);
  if (!parsed || parsed.status !== "confirmed") {
    return null;
  }
  return parsed;
}

function generateVersionToken(): string {
  return `${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
}

export async function getDashboardVersion(): Promise<string> {
  const redis = getRedis();
  const raw = await redis.get<string | number>(REDIS_KEYS.dashboardVersion);
  if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
    return String(raw);
  }

  const initial = generateVersionToken();
  await redis.set(REDIS_KEYS.dashboardVersion, initial);
  return initial;
}

export async function touchDashboardVersion(): Promise<string> {
  const redis = getRedis();
  const next = generateVersionToken();
  await redis.set(REDIS_KEYS.dashboardVersion, next);
  return next;
}

export async function setAttendanceConfirmed(
  dateWib: string,
  confirmedBy: ConfirmedBy,
): Promise<{ record: AttendanceStatusRecord; alreadyConfirmed: boolean }> {
  const existing = await getAttendanceStatus(dateWib);
  if (existing) {
    const existingSource = resolveConfirmationSource(existing.confirmedBy, existing.source);
    await recordMonthlyHistoryEntry(dateWib, {
      status: "attended",
      confirmedAt: existing.confirmedAt,
      source: existingSource,
    });
    return {
      record: existing.source ? existing : { ...existing, source: existingSource },
      alreadyConfirmed: true,
    };
  }

  const resolvedSource = resolveConfirmationSource(confirmedBy);
  const record: AttendanceStatusRecord = {
    status: "confirmed",
    confirmedAt: getNowWibIso(),
    confirmedBy,
    source: resolvedSource,
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.attendanceStatus(dateWib), JSON.stringify(record), {
    ex: ATTENDANCE_STATUS_TTL_SECONDS,
  });
  await recordMonthlyHistoryEntry(dateWib, {
    status: "attended",
    confirmedAt: record.confirmedAt,
    source: resolvedSource,
  });
  await touchDashboardVersion();

  return { record, alreadyConfirmed: false };
}

export type ConfirmAttendanceChannel = "web" | "wa_link" | "email_link" | "wa_chat" | "link";

export async function getTodayAttendanceSummary(
  dateWib: string = getTodayWibDate(),
): Promise<{
  dateWib: string;
  attendance: AttendanceStatusRecord | null;
  offDay: TodayOffDayStatus;
}> {
  const [attendance, offDay] = await Promise.all([
    getAttendanceStatus(dateWib),
    isOffDay(dateWib),
  ]);
  return { dateWib, attendance, offDay };
}

export async function confirmAttendanceForToday(params: {
  channel: ConfirmAttendanceChannel;
  dateWib?: string;
}): Promise<{
  status: "confirmed" | "already_confirmed" | "off_day";
  dateWib: string;
  record: AttendanceStatusRecord | null;
  alreadyConfirmed: boolean;
  offDay: TodayOffDayStatus;
}> {
  const targetDate = params.dateWib ?? getTodayWibDate();
  const offDay = await isOffDay(targetDate);

  if (params.channel === "wa_chat" && offDay.isOff) {
    return {
      status: "off_day",
      dateWib: targetDate,
      record: null,
      alreadyConfirmed: false,
      offDay,
    };
  }

  const confirmedBy: ConfirmedBy =
    params.channel === "web"
      ? "dashboard_manual"
      : params.channel === "wa_link" || params.channel === "wa_chat"
        ? "whatsapp"
        : params.channel === "email_link"
          ? "email"
          : "link";

  const { record, alreadyConfirmed } = await setAttendanceConfirmed(targetDate, confirmedBy);

  if (!alreadyConfirmed) {
    const summaryByChannel: Record<ConfirmAttendanceChannel, string> = {
      web: `Absen ${targetDate} dikonfirmasi manual melalui dashboard.`,
      wa_link: `Absen ${targetDate} dikonfirmasi melalui WhatsApp.`,
      wa_chat: `Absen ${targetDate} dikonfirmasi melalui chat WhatsApp.`,
      email_link: `Absen ${targetDate} dikonfirmasi melalui Email.`,
      link: `Absen ${targetDate} dikonfirmasi lewat link.`,
    };
    await appendActivityLog({
      type: "attendance_confirmed",
      summary: summaryByChannel[params.channel],
      result: "success",
    });
  }

  return {
    status: alreadyConfirmed ? "already_confirmed" : "confirmed",
    dateWib: targetDate,
    record,
    alreadyConfirmed,
    offDay,
  };
}

export async function resetAttendanceStatus(
  dateWib: string,
  clearSentLocks = false,
): Promise<void> {
  const redis = getRedis();
  const keysToDelete: string[] = [REDIS_KEYS.attendanceStatus(dateWib)];

  if (clearSentLocks) {
    keysToDelete.push(
      REDIS_KEYS.attendanceSent(dateWib, "morning"),
      REDIS_KEYS.attendanceSent(dateWib, "afternoon"),
      REDIS_KEYS.attendanceSent(dateWib, "urgent"),
    );
  }

  await Promise.all([
    redis.del(...keysToDelete),
    redis.hdel(REDIS_KEYS.attendanceHistoryMonth(dateWib.slice(0, 7)), dateWib),
  ]);
  await touchDashboardVersion();
}

async function recordMonthlyHistoryEntry(
  dateWib: string,
  entry: MonthlyAttendanceHistoryEntry,
): Promise<void> {
  if (!isValidYmdDate(dateWib)) return;
  const monthKey = REDIS_KEYS.attendanceHistoryMonth(dateWib.slice(0, 7));
  const redis = getRedis();

  const existingStartRaw = await redis.get<string>(REDIS_KEYS.attendanceTrackingStart);
  const existingStart =
    typeof existingStartRaw === "string" && isValidYmdDate(existingStartRaw)
      ? existingStartRaw
      : null;

  const pipeline = redis.pipeline();
  pipeline.hset(monthKey, { [dateWib]: JSON.stringify(entry) });
  pipeline.expire(monthKey, ATTENDANCE_HISTORY_TTL_SECONDS);
  if (!existingStart || dateWib < existingStart) {
    pipeline.set(REDIS_KEYS.attendanceTrackingStart, dateWib);
  }
  await pipeline.exec();
}

export async function setManualHistoryAttendance(
  dateWib: string,
  action: "mark_attended" | "mark_missed",
): Promise<void> {
  const todayWib = getTodayWibDate();

  if (action === "mark_attended") {
    const confirmedAt = getNowWibIso();
    if (dateWib === todayWib) {
      const redis = getRedis();
      const record: AttendanceStatusRecord = {
        status: "confirmed",
        confirmedAt,
        confirmedBy: "dashboard_manual",
      };
      await redis.set(REDIS_KEYS.attendanceStatus(todayWib), JSON.stringify(record), {
        ex: ATTENDANCE_STATUS_TTL_SECONDS,
      });
    }
    await recordMonthlyHistoryEntry(dateWib, {
      status: "attended",
      confirmedAt,
      source: "manual",
    });
    await touchDashboardVersion();
    return;
  }

  if (dateWib === todayWib) {
    await resetAttendanceStatus(todayWib, false);
    return;
  }

  await recordMonthlyHistoryEntry(dateWib, { status: "missed" });
  await touchDashboardVersion();
}

export async function getMonthlyAttendanceHistory(
  monthYyyyMm: string,
): Promise<MonthlyAttendanceHistoryData> {
  const todayWib = getTodayWibDate();
  const [yearStr, monthStr] = monthYyyyMm.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad2 = (n: number) => String(n).padStart(2, "0");

  const redis = getRedis();
  const monthKey = REDIS_KEYS.attendanceHistoryMonth(monthYyyyMm);

  const [
    rawHistoryMap,
    rawTrackingStart,
    weeklyOffDays,
    offDayEntries,
    activeOverrideDates,
    todayStatus,
    recentLogs,
  ] = await Promise.all([
    redis.hgetall<Record<string, unknown>>(monthKey),
    redis.get<string>(REDIS_KEYS.attendanceTrackingStart),
    getWeeklyOffDays(),
    getUpcomingOffDays(todayWib),
    getActiveOverrideDates(todayWib),
    getAttendanceStatus(todayWib),
    getRecentActivityLogs(ACTIVITY_LOG_MAX_ENTRIES),
  ]);

  const historyMap = new Map<string, MonthlyAttendanceHistoryEntry>();

  if (rawHistoryMap && typeof rawHistoryMap === "object") {
    for (const [field, rawVal] of Object.entries(rawHistoryMap)) {
      if (!isValidYmdDate(field)) continue;
      const parsed = parseStoredJson<MonthlyAttendanceHistoryEntry>(rawVal);
      if (parsed && (parsed.status === "attended" || parsed.status === "missed")) {
        historyMap.set(field, parsed);
      }
    }
  }

  // Backward compatibility: gabungkan key harian absen:status:{todayWib} bila belum ada di hash bulanan.
  if (todayWib.startsWith(`${monthYyyyMm}-`) && todayStatus && !historyMap.has(todayWib)) {
    historyMap.set(todayWib, {
      status: "attended",
      confirmedAt: todayStatus.confirmedAt,
      source: resolveConfirmationSource(todayStatus.confirmedBy, todayStatus.source),
    });
  }

  // Backward compatibility: pulihkan jejak konfirmasi dari Log Aktivitas yang masih tersimpan di Redis.
  const logStateByDate = new Map<string, MonthlyAttendanceHistoryEntry | "reset">();
  for (const log of [...recentLogs].reverse()) {
    const dateMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(log.summary);
    const logDate = dateMatch?.[1];
    if (!logDate || !isValidYmdDate(logDate)) continue;

    if (log.type === "attendance_confirmed") {
      const lowerSummary = log.summary.toLowerCase();
      const source = lowerSummary.includes("whatsapp")
        ? "whatsapp"
        : lowerSummary.includes("melalui email")
          ? "email"
          : lowerSummary.includes("manual")
            ? "manual"
            : "link";
      logStateByDate.set(logDate, {
        status: "attended",
        confirmedAt: log.timestamp,
        source,
      });
    } else if (log.type === "attendance_reset") {
      logStateByDate.set(logDate, "reset");
    }
  }

  for (const [dateKey, state] of logStateByDate.entries()) {
    if (dateKey.startsWith(`${monthYyyyMm}-`) && !historyMap.has(dateKey) && state !== "reset") {
      historyMap.set(dateKey, state);
    }
  }

  // Tentukan trackingStartDate deterministik agar masa lalu sebelum bot dipakai tidak menjadi merah palsu.
  const candidateStartDates: string[] = [];
  if (typeof rawTrackingStart === "string" && isValidYmdDate(rawTrackingStart)) {
    candidateStartDates.push(rawTrackingStart);
  }
  for (const key of historyMap.keys()) {
    candidateStartDates.push(key);
  }
  for (const log of recentLogs) {
    const m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(log.summary);
    if (m?.[1] && isValidYmdDate(m[1])) {
      candidateStartDates.push(m[1]);
    }
    if (log.timestamp && log.timestamp.length >= 10 && isValidYmdDate(log.timestamp.slice(0, 10))) {
      candidateStartDates.push(log.timestamp.slice(0, 10));
    }
  }

  const trackingStartDate =
    candidateStartDates.length > 0
      ? candidateStartDates.sort((a, b) => a.localeCompare(b))[0]!
      : todayWib;

  if (!rawTrackingStart || !isValidYmdDate(rawTrackingStart)) {
    await redis.set(REDIS_KEYS.attendanceTrackingStart, trackingStartDate);
  }

  const days: MonthlyAttendanceDayItem[] = [];
  let attended = 0;
  let missed = 0;
  let holiday = 0;
  let pending = 0;

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateWib = `${monthYyyyMm}-${pad2(day)}`;
    const jsDow = getWibDayOfWeekFromYmd(dateWib); // 0 (Min) .. 6 (Sab)
    const dayOfWeek = jsDow === 0 ? 7 : jsDow; // 1 (Sen) .. 7 (Min)

    const offStatus = resolveDateOffStatus({
      dateWib,
      weeklyOffDays,
      offDayEntries,
      activeOverrideDates,
    });
    const historyEntry = historyMap.get(dateWib);
    const holidayLabel = offStatus.isOff
      ? offStatus.reasonLabel ?? (offStatus.note ? `Libur (${offStatus.note})` : "Hari libur")
      : null;

    let status: MonthlyAttendanceDayItem["status"];
    let confirmedAtWib: string | null = null;
    let source: MonthlyAttendanceDayItem["source"] = null;

    if (historyEntry?.status === "attended") {
      status = "attended";
      confirmedAtWib = historyEntry.confirmedAt ? formatIsoToWibTime(historyEntry.confirmedAt) : null;
      source = historyEntry.source ?? "link";
      attended += 1;
    } else if (historyEntry?.status === "missed") {
      status = "missed";
      missed += 1;
    } else if (dateWib > todayWib) {
      status = "future";
    } else if (offStatus.isOff) {
      status = "holiday";
      holiday += 1;
    } else if (dateWib === todayWib) {
      status = "today_pending";
      pending = 1;
    } else if (dateWib < trackingStartDate) {
      status = "before_tracking";
    } else {
      status = "missed";
      missed += 1;
    }

    days.push({
      dateWib,
      day,
      dayOfWeek,
      status,
      confirmedAtWib,
      source,
      holidayLabel,
    });
  }

  const activeDays = attended + missed;
  const ratePercent = activeDays > 0 ? Math.round((attended / activeDays) * 100) : null;

  return {
    month: monthYyyyMm,
    todayWib,
    trackingStartDate,
    summary: {
      attended,
      missed,
      holiday,
      pending,
      activeDays,
      ratePercent,
    },
    days,
  };
}

export async function getStageSentAt(
  dateWib: string,
  stage: AttendanceStage,
): Promise<string | null> {
  const redis = getRedis();
  const raw = await redis.get<string>(REDIS_KEYS.attendanceSent(dateWib, stage));
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

export async function getAllStageSentAt(
  dateWib: string,
): Promise<Record<AttendanceStage, string | null>> {
  const redis = getRedis();
  const values = await redis.mget<(string | null)[]>(
    REDIS_KEYS.attendanceSent(dateWib, "morning"),
    REDIS_KEYS.attendanceSent(dateWib, "afternoon"),
    REDIS_KEYS.attendanceSent(dateWib, "urgent"),
  );

  const normalize = (val: unknown): string | null =>
    typeof val === "string" && val.length > 0 ? val : null;

  return {
    morning: normalize(values[0]),
    afternoon: normalize(values[1]),
    urgent: normalize(values[2]),
  };
}

export async function setStageSentLock(
  dateWib: string,
  stage: AttendanceStage,
  sentAtWib: string = getNowWibIso(),
): Promise<string> {
  const redis = getRedis();
  await redis.set(REDIS_KEYS.attendanceSent(dateWib, stage), sentAtWib, {
    ex: ATTENDANCE_SENT_TTL_SECONDS,
  });
  await touchDashboardVersion();
  return sentAtWib;
}

export async function getBotPauseConfig(): Promise<BotPauseConfig> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botPaused);
  const parsed = parseStoredJson<BotPauseConfig>(raw);

  if (!parsed || typeof parsed.paused !== "boolean") {
    return { paused: false, updatedAt: "" };
  }

  return {
    paused: parsed.paused,
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    ...(parsed.note ? { note: parsed.note } : {}),
  };
}

export async function setBotPauseConfig(
  paused: boolean,
  note?: string,
): Promise<BotPauseConfig> {
  const cleanNote = note?.trim();
  const config: BotPauseConfig = {
    paused,
    updatedAt: getNowWibIso(),
    ...(paused && cleanNote ? { note: cleanNote } : {}),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botPaused, JSON.stringify(config));
  await touchDashboardVersion();
  return config;
}

function normalizeStoredChannel(raw: unknown): NotificationChannel {
  if (raw === "email" || raw === "whatsapp" || raw === "both") {
    return raw;
  }
  return "email";
}

function normalizeStoredWhatsApp(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) {
    return undefined;
  }
  const normalized = normalizeIndonesianPhone(raw);
  return isValidIndonesianPhone(normalized) ? normalized : undefined;
}

export async function getActiveRecipient(): Promise<ActiveRecipientConfig> {
  const env = getEnv();
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botRecipient);
  const parsed = parseStoredJson<ActiveRecipientConfig>(raw);

  if (
    parsed &&
    typeof parsed.name === "string" &&
    parsed.name.trim().length > 0 &&
    typeof parsed.email === "string" &&
    parsed.email.trim().length > 0
  ) {
    const whatsapp = normalizeStoredWhatsApp(parsed.whatsapp);
    const channel = normalizeStoredChannel(parsed.channel);
    return {
      name: parsed.name.trim(),
      email: parsed.email.trim().toLowerCase(),
      ...(whatsapp ? { whatsapp } : {}),
      channel,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  }

  return {
    name: env.PARTNER_NAME,
    email: env.PARTNER_EMAIL,
    channel: "email",
    updatedAt: "",
  };
}

export async function setActiveRecipient(input: {
  name: string;
  email: string;
  whatsapp?: string;
  channel?: NotificationChannel;
}): Promise<ActiveRecipientConfig> {
  const whatsapp = normalizeStoredWhatsApp(input.whatsapp);
  const channel = normalizeStoredChannel(input.channel);
  const config: ActiveRecipientConfig = {
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    ...(whatsapp ? { whatsapp } : {}),
    channel,
    updatedAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botRecipient, JSON.stringify(config));

  const channelLabel =
    channel === "both" ? "Email + WhatsApp" : channel === "whatsapp" ? "WhatsApp" : "Email";
  await appendActivityLog({
    type: "recipient_updated",
    summary: `Penerima aktif diperbarui ke ${config.name} (${config.email}${whatsapp ? `, WA: ${whatsapp}` : ""}, kanal: ${channelLabel}).`,
    result: "success",
  });

  return config;
}

export async function getActiveSenderName(): Promise<string> {
  const env = getEnv();
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botSender);
  const parsed = parseStoredJson<ActiveSenderConfig>(raw);

  if (parsed && typeof parsed.name === "string" && parsed.name.trim().length > 0) {
    return sanitizeSenderDisplayName(parsed.name, env.SENDER_NAME);
  }

  return sanitizeSenderDisplayName(env.SENDER_NAME);
}

export async function setActiveSenderName(name: string): Promise<ActiveSenderConfig> {
  const env = getEnv();
  const sanitized = sanitizeSenderDisplayName(name, env.SENDER_NAME);
  const config: ActiveSenderConfig = {
    name: sanitized,
    updatedAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botSender, JSON.stringify(config));

  await appendActivityLog({
    type: "sender_updated",
    summary: `Nama pengirim default diperbarui ke "${config.name}".`,
    result: "success",
  });

  return config;
}

export async function getActiveCustomMessage(
  todayWib: string,
): Promise<CustomMessageConfig | null> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botCustomMessage);
  const parsed = parseStoredJson<CustomMessageConfig>(raw);

  if (!parsed || typeof parsed.message !== "string" || parsed.message.trim().length === 0) {
    return null;
  }

  const scope: CustomMessageScope = parsed.scope === "always" ? "always" : "today_only";
  if (scope === "today_only" && parsed.activeDate !== todayWib) {
    return null;
  }

  return {
    message: parsed.message.trim(),
    scope,
    ...(parsed.activeDate ? { activeDate: parsed.activeDate } : {}),
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
  };
}

export async function clearCustomMessage(): Promise<void> {
  const redis = getRedis();
  await redis.del(REDIS_KEYS.botCustomMessage);

  await appendActivityLog({
    type: "message_updated",
    summary: "Pesan khusus pengingat dihapus.",
    result: "success",
  });
}

export async function setCustomMessage(input: {
  message: string;
  scope: CustomMessageScope;
  todayWib: string;
}): Promise<CustomMessageConfig | null> {
  const trimmed = input.message.trim();
  if (!trimmed) {
    await clearCustomMessage();
    return null;
  }

  const config: CustomMessageConfig = {
    message: trimmed,
    scope: input.scope,
    ...(input.scope === "today_only" ? { activeDate: input.todayWib } : {}),
    updatedAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botCustomMessage, JSON.stringify(config));

  const scopeLabel = input.scope === "today_only" ? `hari ini (${input.todayWib})` : "permanen";
  await appendActivityLog({
    type: "message_updated",
    summary: `Pesan khusus pengingat disimpan (${scopeLabel}).`,
    result: "success",
  });

  return config;
}

function parseWeeklyOffDaysRaw(raw: unknown): number[] {
  const parsed = parseStoredJson<{ days?: unknown } | unknown[]>(raw);
  if (Array.isArray(parsed)) {
    return normalizeWeeklyOffDays(parsed);
  }
  if (parsed && typeof parsed === "object" && "days" in parsed) {
    return normalizeWeeklyOffDays(parsed.days);
  }
  return [];
}

export async function getWeeklyOffDays(): Promise<number[]> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botWeeklyOffDays);
  return parseWeeklyOffDaysRaw(raw);
}

export async function setWeeklyOffDays(days: number[]): Promise<number[]> {
  const normalized = normalizeWeeklyOffDays(days);
  const redis = getRedis();
  await redis.set(
    REDIS_KEYS.botWeeklyOffDays,
    JSON.stringify({ days: normalized, updatedAt: getNowWibIso() }),
  );

  const summary = formatWeeklyOffDaysSummary(normalized);
  const logSummary = summary.isNone
    ? "Libur rutin mingguan dinonaktifkan (bot aktif setiap hari)."
    : summary.isAllOff
      ? "Libur rutin mingguan diperbarui: Semua hari (Senin–Minggu)."
      : `Libur rutin mingguan diperbarui: ${summary.offDaysText} (bot aktif: ${summary.activeDaysText}).`;

  await appendActivityLog({
    type: "off_days_updated",
    summary: logSummary,
    result: "success",
  });

  return normalized;
}

export async function getActiveOverrideDates(todayWib: string): Promise<string[]> {
  const redis = getRedis();
  const rawHash = await redis.hgetall<Record<string, unknown>>(REDIS_KEYS.botActiveOverrides);
  if (!rawHash) {
    return [];
  }

  const pastFields: string[] = [];
  const activeDates: string[] = [];

  for (const [field] of Object.entries(rawHash)) {
    if (!isValidYmdDate(field) || field < todayWib) {
      pastFields.push(field);
      continue;
    }
    activeDates.push(field);
  }

  if (pastFields.length > 0) {
    await redis.hdel(REDIS_KEYS.botActiveOverrides, ...pastFields);
  }

  return activeDates.sort();
}

export async function setActiveOverrideDate(
  dateWib: string,
  activeOverride: boolean,
): Promise<boolean> {
  const redis = getRedis();
  if (activeOverride) {
    // Jika tanggal tersebut juga ada di daftar libur khusus, hapus dulu agar override langsung aktif.
    await Promise.all([
      redis.hdel(REDIS_KEYS.botOffDays, dateWib),
      redis.hset(REDIS_KEYS.botActiveOverrides, {
        [dateWib]: JSON.stringify({ date: dateWib, createdAt: getNowWibIso() }),
      }),
    ]);

    await appendActivityLog({
      type: "off_days_updated",
      summary: `Pengingat diaktifkan khusus untuk ${dateWib} (override libur rutin).`,
      result: "success",
    });
    return true;
  }

  const removed = await redis.hdel(REDIS_KEYS.botActiveOverrides, dateWib);
  if (removed > 0) {
    await appendActivityLog({
      type: "off_days_updated",
      summary: `Override aktif khusus ${dateWib} dibatalkan (kembali mengikuti jadwal libur rutin).`,
      result: "success",
    });
  }
  return removed > 0;
}

export async function isOffDay(dateWib: string): Promise<TodayOffDayStatus> {
  const redis = getRedis();
  const [rawDateEntry, rawWeekly, rawOverride] = await Promise.all([
    redis.hget(REDIS_KEYS.botOffDays, dateWib),
    redis.get(REDIS_KEYS.botWeeklyOffDays),
    redis.hget(REDIS_KEYS.botActiveOverrides, dateWib),
  ]);

  const parsedDate = parseStoredJson<OffDayEntry>(rawDateEntry);
  const offDayEntries =
    parsedDate && parsedDate.date === dateWib ? [parsedDate] : [];
  const weeklyOffDays = parseWeeklyOffDaysRaw(rawWeekly);
  const activeOverrideDates = rawOverride ? [dateWib] : [];

  return resolveDateOffStatus({
    dateWib,
    weeklyOffDays,
    offDayEntries,
    activeOverrideDates,
  });
}

export async function getUpcomingOffDays(todayWib: string): Promise<OffDayEntry[]> {
  const redis = getRedis();
  const rawHash = await redis.hgetall<Record<string, unknown>>(REDIS_KEYS.botOffDays);
  if (!rawHash) {
    return [];
  }

  const pastFields: string[] = [];
  const upcoming: OffDayEntry[] = [];

  for (const [field, value] of Object.entries(rawHash)) {
    const parsed = parseStoredJson<OffDayEntry>(value);
    const entryDate = parsed?.date && isValidYmdDate(parsed.date) ? parsed.date : field;

    if (!isValidYmdDate(entryDate) || entryDate < todayWib) {
      pastFields.push(field);
      continue;
    }

    upcoming.push({
      date: entryDate,
      ...(parsed?.note?.trim() ? { note: parsed.note.trim() } : {}),
      createdAt: typeof parsed?.createdAt === "string" ? parsed.createdAt : "",
    });
  }

  if (pastFields.length > 0) {
    await redis.hdel(REDIS_KEYS.botOffDays, ...pastFields);
  }

  return upcoming.sort((a, b) => a.date.localeCompare(b.date));
}

export async function addOffDays(
  items: Array<{ date: string; note?: string }>,
): Promise<OffDayEntry[]> {
  if (items.length === 0) {
    return [];
  }

  const createdAt = getNowWibIso();
  const deduped = new Map<string, OffDayEntry>();

  for (const item of items) {
    const cleanNote = item.note?.trim();
    deduped.set(item.date, {
      date: item.date,
      ...(cleanNote ? { note: cleanNote } : {}),
      createdAt,
    });
  }

  const entries = Array.from(deduped.values()).sort((a, b) => a.date.localeCompare(b.date));
  const payload: Record<string, string> = {};
  for (const entry of entries) {
    payload[entry.date] = JSON.stringify(entry);
  }

  const redis = getRedis();
  await Promise.all([
    redis.hset(REDIS_KEYS.botOffDays, payload),
    redis.hdel(REDIS_KEYS.botActiveOverrides, ...entries.map((entry) => entry.date)),
  ]);

  const dateSummary =
    entries.length === 1
      ? `${entries[0]?.date}${entries[0]?.note ? ` (${entries[0].note})` : ""}`
      : `${entries.length} tanggal (${entries[0]?.date} s.d. ${entries[entries.length - 1]?.date})`;

  await appendActivityLog({
    type: "off_days_updated",
    summary: `Tanggal libur ditambahkan: ${dateSummary}.`,
    result: "success",
  });

  return entries;
}

export async function removeOffDay(dateWib: string): Promise<boolean> {
  const redis = getRedis();
  const removed = await redis.hdel(REDIS_KEYS.botOffDays, dateWib);

  if (removed > 0) {
    await appendActivityLog({
      type: "off_days_updated",
      summary: `Tanggal libur dibatalkan: ${dateWib}.`,
      result: "success",
    });
    return true;
  }

  return false;
}

export async function syncScheduleOffDaysToAttendance(params: {
  prevSyncedOffDates: string[];
  nextOffDates: string[];
}): Promise<{ addedCount: number; removedCount: number; syncedDates: string[] }> {
  const redis = getRedis();
  const nextSet = new Set(params.nextOffDates.filter((d) => isValidYmdDate(d)));
  const prevSet = new Set(params.prevSyncedOffDates.filter((d) => isValidYmdDate(d)));

  const toRemove = Array.from(prevSet).filter((d) => !nextSet.has(d));
  const nextSorted = Array.from(nextSet).sort((a, b) => a.localeCompare(b));

  const rawHash = await redis.hgetall<Record<string, unknown>>(REDIS_KEYS.botOffDays);
  const existingMap = new Map<string, OffDayEntry>();
  if (rawHash) {
    for (const [field, value] of Object.entries(rawHash)) {
      const parsed = parseStoredJson<OffDayEntry>(value);
      const entryDate = parsed?.date && isValidYmdDate(parsed.date) ? parsed.date : field;
      if (isValidYmdDate(entryDate)) {
        existingMap.set(entryDate, {
          date: entryDate,
          ...(parsed?.note?.trim() ? { note: parsed.note.trim() } : {}),
          createdAt: typeof parsed?.createdAt === "string" ? parsed.createdAt : "",
        });
      }
    }
  }

  if (toRemove.length > 0) {
    await redis.hdel(REDIS_KEYS.botOffDays, ...toRemove);
  }

  let addedCount = 0;
  if (nextSorted.length > 0) {
    const createdAt = getNowWibIso();
    const payload: Record<string, string> = {};
    for (const date of nextSorted) {
      const existing = existingMap.get(date);
      if (!existing) {
        addedCount += 1;
      }
      const entry: OffDayEntry = {
        date,
        note: existing?.note?.trim() || "Libur Dinas (L/C)",
        createdAt: existing?.createdAt || createdAt,
      };
      payload[date] = JSON.stringify(entry);
    }

    await Promise.all([
      redis.hset(REDIS_KEYS.botOffDays, payload),
      redis.hdel(REDIS_KEYS.botActiveOverrides, ...nextSorted),
    ]);
  }

  await touchDashboardVersion();

  return {
    addedCount,
    removedCount: toRemove.length,
    syncedDates: nextSorted,
  };
}

export const DEFAULT_ATTENDANCE_SCHEDULE: AttendanceScheduleConfig = {
  morning: { enabled: true, time: "09:00" },
  afternoon: { enabled: true, time: "15:00" },
  urgent: { enabled: true, time: "20:30" },
  updatedAt: "",
};

function sanitizeStageConfig(
  raw: Partial<ScheduleStageConfig> | undefined,
  fallback: ScheduleStageConfig,
): ScheduleStageConfig {
  if (
    raw &&
    typeof raw.enabled === "boolean" &&
    typeof raw.time === "string" &&
    isValidHmTime(raw.time)
  ) {
    return { enabled: raw.enabled, time: raw.time };
  }
  return { ...fallback };
}

export async function getActiveSchedule(): Promise<AttendanceScheduleConfig> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botSchedule);
  const parsed = parseStoredJson<Partial<AttendanceScheduleConfig>>(raw);

  if (!parsed) {
    return {
      morning: { ...DEFAULT_ATTENDANCE_SCHEDULE.morning },
      afternoon: { ...DEFAULT_ATTENDANCE_SCHEDULE.afternoon },
      urgent: { ...DEFAULT_ATTENDANCE_SCHEDULE.urgent },
      updatedAt: "",
    };
  }

  return {
    morning: sanitizeStageConfig(parsed.morning, DEFAULT_ATTENDANCE_SCHEDULE.morning),
    afternoon: sanitizeStageConfig(parsed.afternoon, DEFAULT_ATTENDANCE_SCHEDULE.afternoon),
    urgent: sanitizeStageConfig(parsed.urgent, DEFAULT_ATTENDANCE_SCHEDULE.urgent),
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
  };
}

export async function setActiveSchedule(input: {
  morning: ScheduleStageConfig;
  afternoon: ScheduleStageConfig;
  urgent: ScheduleStageConfig;
}): Promise<AttendanceScheduleConfig> {
  const config: AttendanceScheduleConfig = {
    morning: { enabled: input.morning.enabled, time: input.morning.time },
    afternoon: { enabled: input.afternoon.enabled, time: input.afternoon.time },
    urgent: { enabled: input.urgent.enabled, time: input.urgent.time },
    updatedAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botSchedule, JSON.stringify(config));

  const parts: string[] = [
    `Pagi ${config.morning.enabled ? config.morning.time : "nonaktif"}`,
    `Sore ${config.afternoon.enabled ? config.afternoon.time : "nonaktif"}`,
    `Urgent ${config.urgent.enabled ? config.urgent.time : "nonaktif"}`,
  ];

  await appendActivityLog({
    type: "schedule_updated",
    summary: `Jadwal pengingat diperbarui (${parts.join(", ")} WIB).`,
    result: "success",
  });

  return config;
}

export const DEFAULT_ATTENDANCE_ICS_CONFIG: AttendanceIcsConfig = {
  enabledStages: {
    morning: true,
    afternoon: false,
    urgent: false,
  },
  manualIncludeIcs: true,
  startOffsetMinutes: 15,
  durationMinutes: 30,
  alarmBeforeMinutes: 5,
  updatedAt: "",
};

const VALID_START_OFFSETS = new Set<IcsStartOffsetMinutes>([10, 15, 20, 30, 45, 60]);
const VALID_DURATIONS = new Set<IcsDurationMinutes>([15, 30, 60]);
const VALID_ALARMS = new Set<IcsAlarmBeforeMinutes>([0, 5, 10, 15, 30]);

export function sanitizeAttendanceIcsConfig(
  raw: Partial<AttendanceIcsConfig> | null | undefined,
): AttendanceIcsConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_ATTENDANCE_ICS_CONFIG,
      enabledStages: { ...DEFAULT_ATTENDANCE_ICS_CONFIG.enabledStages },
    };
  }

  const startOffsetMinutes = VALID_START_OFFSETS.has(raw.startOffsetMinutes as IcsStartOffsetMinutes)
    ? (raw.startOffsetMinutes as IcsStartOffsetMinutes)
    : DEFAULT_ATTENDANCE_ICS_CONFIG.startOffsetMinutes;

  const durationMinutes = VALID_DURATIONS.has(raw.durationMinutes as IcsDurationMinutes)
    ? (raw.durationMinutes as IcsDurationMinutes)
    : DEFAULT_ATTENDANCE_ICS_CONFIG.durationMinutes;

  let alarmBeforeMinutes = VALID_ALARMS.has(raw.alarmBeforeMinutes as IcsAlarmBeforeMinutes)
    ? (raw.alarmBeforeMinutes as IcsAlarmBeforeMinutes)
    : DEFAULT_ATTENDANCE_ICS_CONFIG.alarmBeforeMinutes;

  if (startOffsetMinutes - alarmBeforeMinutes < 5) {
    alarmBeforeMinutes = 5;
    if (startOffsetMinutes - alarmBeforeMinutes < 5) {
      alarmBeforeMinutes = 0;
    }
  }

  return {
    enabledStages: {
      morning:
        typeof raw.enabledStages?.morning === "boolean"
          ? raw.enabledStages.morning
          : DEFAULT_ATTENDANCE_ICS_CONFIG.enabledStages.morning,
      afternoon:
        typeof raw.enabledStages?.afternoon === "boolean"
          ? raw.enabledStages.afternoon
          : DEFAULT_ATTENDANCE_ICS_CONFIG.enabledStages.afternoon,
      urgent:
        typeof raw.enabledStages?.urgent === "boolean"
          ? raw.enabledStages.urgent
          : DEFAULT_ATTENDANCE_ICS_CONFIG.enabledStages.urgent,
    },
    manualIncludeIcs:
      typeof raw.manualIncludeIcs === "boolean"
        ? raw.manualIncludeIcs
        : DEFAULT_ATTENDANCE_ICS_CONFIG.manualIncludeIcs,
    startOffsetMinutes,
    durationMinutes,
    alarmBeforeMinutes,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

export async function getActiveIcsConfig(): Promise<AttendanceIcsConfig> {
  const redis = getRedis();
  const raw = await redis.get(REDIS_KEYS.botIcs);
  return sanitizeAttendanceIcsConfig(parseStoredJson<Partial<AttendanceIcsConfig>>(raw));
}

export async function setActiveIcsConfig(
  input: Omit<AttendanceIcsConfig, "updatedAt">,
): Promise<AttendanceIcsConfig> {
  const config: AttendanceIcsConfig = {
    ...sanitizeAttendanceIcsConfig(input),
    updatedAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.set(REDIS_KEYS.botIcs, JSON.stringify(config));

  const stages: string[] = [];
  if (config.enabledStages.morning) stages.push("Pagi");
  if (config.enabledStages.afternoon) stages.push("Siang/Sore");
  if (config.enabledStages.urgent) stages.push("Urgent");
  const stagesText = stages.length > 0 ? stages.join(", ") : "tidak ada";
  const alarmText =
    config.alarmBeforeMinutes === 0 ? "saat mulai" : `-${config.alarmBeforeMinutes}m`;

  await appendActivityLog({
    type: "ics_config_updated",
    summary: `Pengaturan .ics diperbarui (Tahap: ${stagesText} · Mulai +${config.startOffsetMinutes}m · Durasi ${config.durationMinutes}m · Alarm ${alarmText}).`,
    result: "success",
  });

  return config;
}

export const BOT_HEALTH_ERROR_TTL_SECONDS = 86_400; // 24 jam

export function parseBotHealthError(raw: unknown): BotHealthErrorRecord | null {
  const parsed = parseStoredJson<BotHealthErrorRecord>(raw);
  if (
    !parsed ||
    (parsed.type !== "smtp" && parsed.type !== "cron" && parsed.type !== "config") ||
    typeof parsed.message !== "string" ||
    parsed.message.trim().length === 0 ||
    typeof parsed.at !== "string"
  ) {
    return null;
  }
  return parsed;
}

export async function recordBotHealthError(input: {
  type: "smtp" | "cron" | "config";
  message: unknown;
  stage?: string;
}): Promise<BotHealthErrorRecord> {
  const record: BotHealthErrorRecord = {
    type: input.type,
    message: sanitizeHealthErrorMessage(input.message),
    ...(input.stage ? { stage: input.stage } : {}),
    at: getNowWibIso(),
  };
  const redis = getRedis();
  const pipeline = redis.pipeline();
  pipeline.set(REDIS_KEYS.botHealthLastError, JSON.stringify(record), {
    ex: BOT_HEALTH_ERROR_TTL_SECONDS,
  });
  pipeline.set(REDIS_KEYS.dashboardVersion, generateVersionToken());
  await pipeline.exec();
  return record;
}

export async function clearBotHealthError(onlyType?: "smtp" | "cron" | "config"): Promise<void> {
  const redis = getRedis();
  if (onlyType) {
    const existing = parseBotHealthError(await redis.get(REDIS_KEYS.botHealthLastError));
    if (!existing || existing.type !== onlyType) {
      return;
    }
  }
  await redis.del(REDIS_KEYS.botHealthLastError);
}

export async function recordBotHealthVerified(): Promise<string> {
  const nowIso = getNowWibIso();
  const redis = getRedis();
  await redis.set(REDIS_KEYS.botHealthLastVerified, nowIso);
  return nowIso;
}

export async function appendActivityLogIfNotDuplicate(input: {
  type: ActivityLogType;
  summary: string;
  result: ActivityLogResult;
}): Promise<ActivityLogEntry | null> {
  const latest = await getRecentActivityLogs(1);
  if (latest[0] && latest[0].type === input.type && latest[0].summary === input.summary) {
    return null;
  }
  return appendActivityLog(input);
}

export const CRON_HEALTHY_MAX_AGE_MINUTES = 35;

export async function acquireStageProcessingLock(
  dateWib: string,
  stage: AttendanceStage,
  ttlSeconds = 120,
): Promise<boolean> {
  const redis = getRedis();
  const result = await redis.set(
    REDIS_KEYS.attendanceProcessing(dateWib, stage),
    getNowWibIso(),
    { nx: true, ex: ttlSeconds },
  );
  return result === "OK";
}

export async function releaseStageProcessingLock(
  dateWib: string,
  stage: AttendanceStage,
): Promise<void> {
  const redis = getRedis();
  await redis.del(REDIS_KEYS.attendanceProcessing(dateWib, stage));
}

export async function recordCronPing(input: {
  status: string;
  stageTriggered?: string | null;
  source?: string | null;
}): Promise<CronPingRecord> {
  const now = new Date();
  const record: CronPingRecord = {
    timestamp: now.toISOString(),
    wibTime: getNowWibTimeLabel(now),
    status: input.status,
    stageTriggered: input.stageTriggered ?? null,
    source: input.source ?? null,
  };
  const redis = getRedis();
  await redis.set(REDIS_KEYS.lastCronPing, JSON.stringify(record));
  return record;
}

export function buildCronHealthSummary(
  rawPing: unknown,
  now: Date = new Date(),
): CronHealthSummary {
  const parsed = parseStoredJson<CronPingRecord>(rawPing);
  if (!parsed || typeof parsed.timestamp !== "string") {
    return {
      status: "never",
      lastPingAt: null,
      lastPingWib: null,
      lastStatus: null,
      stageTriggered: null,
      source: null,
      minutesSinceLastPing: null,
    };
  }

  const pingMs = Date.parse(parsed.timestamp);
  if (!Number.isFinite(pingMs)) {
    return {
      status: "never",
      lastPingAt: null,
      lastPingWib: null,
      lastStatus: null,
      stageTriggered: null,
      source: null,
      minutesSinceLastPing: null,
    };
  }

  const minutesSinceLastPing = Math.max(0, Math.floor((now.getTime() - pingMs) / 60_000));
  return {
    status: minutesSinceLastPing <= CRON_HEALTHY_MAX_AGE_MINUTES ? "healthy" : "delayed",
    lastPingAt: parsed.timestamp,
    lastPingWib: typeof parsed.wibTime === "string" ? parsed.wibTime : getNowWibTimeLabel(new Date(pingMs)),
    lastStatus: typeof parsed.status === "string" ? parsed.status : null,
    stageTriggered: typeof parsed.stageTriggered === "string" ? parsed.stageTriggered : null,
    source: typeof parsed.source === "string" ? parsed.source : null,
    minutesSinceLastPing,
  };
}

export interface DashboardRawSnapshot {
  attendance: AttendanceStatusRecord | null;
  sentMap: Record<AttendanceStage, string | null>;
  pauseConfig: BotPauseConfig;
  logs: ActivityLogEntry[];
  recipient: ActiveRecipientConfig;
  senderName: string;
  pinMigrationRecommended: boolean;
  customMessage: CustomMessageConfig | null;
  upcomingOffDays: OffDayEntry[];
  weeklyOffDays: number[];
  activeOverrideDates: string[];
  schedule: AttendanceScheduleConfig;
  icsConfig: AttendanceIcsConfig;
  healthLastError: BotHealthErrorRecord | null;
  cronHealth: CronHealthSummary;
  partnerBotEnabled: boolean;
  version: string;
}

export type PartnerBotActor = "partner_wa" | "owner_wa" | "web_jadwal" | "web_admin";

export function parsePartnerBotEnabledRaw(raw: unknown): boolean {
  if (raw === false || raw === "false" || raw === 0 || raw === "0") {
    return false;
  }
  return true;
}

export async function getPartnerBotEnabled(): Promise<boolean> {
  const redis = getRedis();
  const raw = await redis.get<unknown>(REDIS_KEYS.waPartnerBotEnabled);
  return parsePartnerBotEnabledRaw(raw);
}

export async function setPartnerBotEnabled(
  enabled: boolean,
  actor: PartnerBotActor,
): Promise<boolean> {
  const redis = getRedis();
  await redis.set(REDIS_KEYS.waPartnerBotEnabled, enabled ? "true" : "false");

  const actorLabels: Record<PartnerBotActor, string> = {
    partner_wa: "WA pasangan",
    owner_wa: "WA admin",
    web_jadwal: "halaman /jadwal",
    web_admin: "dashboard",
  };
  const viaLabel = actorLabels[actor];

  await appendActivityLog({
    type: "bot_pause",
    summary: enabled
      ? `Auto-reply chat bot WA pasangan diaktifkan kembali (via ${viaLabel}).`
      : `Auto-reply chat bot WA pasangan dijeda (via ${viaLabel}).`,
    result: "success",
  });

  return enabled;
}

// Ambil seluruh state dashboard dalam 1 round-trip HTTP pipeline untuk efisiensi kuota Upstash REST.
export async function getDashboardSnapshotViaPipeline(
  todayWib: string,
): Promise<DashboardRawSnapshot> {
  const env = getEnv();
  const redis = getRedis();
  const pipeline = redis.pipeline();

  pipeline.get(REDIS_KEYS.attendanceStatus(todayWib));
  pipeline.get(REDIS_KEYS.attendanceSent(todayWib, "morning"));
  pipeline.get(REDIS_KEYS.attendanceSent(todayWib, "afternoon"));
  pipeline.get(REDIS_KEYS.attendanceSent(todayWib, "urgent"));
  pipeline.get(REDIS_KEYS.botPaused);
  pipeline.lrange(REDIS_KEYS.activityLogs, 0, 14);
  pipeline.get(REDIS_KEYS.botRecipient);
  pipeline.get(REDIS_KEYS.botCustomMessage);
  pipeline.hgetall(REDIS_KEYS.botOffDays);
  pipeline.get(REDIS_KEYS.botSchedule);
  pipeline.get(REDIS_KEYS.dashboardVersion);
  pipeline.get(REDIS_KEYS.botSender);
  pipeline.get(REDIS_KEYS.authPinConfig);
  pipeline.get(REDIS_KEYS.lastCronPing);
  pipeline.get(REDIS_KEYS.botIcs);
  pipeline.get(REDIS_KEYS.botHealthLastError);
  pipeline.get(REDIS_KEYS.botWeeklyOffDays);
  pipeline.hgetall(REDIS_KEYS.botActiveOverrides);
  pipeline.get(REDIS_KEYS.waPartnerBotEnabled);

  const results = await pipeline.exec<unknown[]>();

  const rawAttendance = parseStoredJson<AttendanceStatusRecord>(results[0]);
  const attendance =
    rawAttendance && rawAttendance.status === "confirmed" ? rawAttendance : null;

  const normalizeSent = (val: unknown): string | null =>
    typeof val === "string" && val.length > 0 ? val : null;
  const sentMap: Record<AttendanceStage, string | null> = {
    morning: normalizeSent(results[1]),
    afternoon: normalizeSent(results[2]),
    urgent: normalizeSent(results[3]),
  };

  const rawPause = parseStoredJson<BotPauseConfig>(results[4]);
  const pauseConfig: BotPauseConfig =
    rawPause && typeof rawPause.paused === "boolean"
      ? {
          paused: rawPause.paused,
          updatedAt: typeof rawPause.updatedAt === "string" ? rawPause.updatedAt : "",
          ...(rawPause.note ? { note: rawPause.note } : {}),
        }
      : { paused: false, updatedAt: "" };

  const rawLogs = Array.isArray(results[5]) ? results[5] : [];
  const logs: ActivityLogEntry[] = [];
  for (const item of rawLogs) {
    const parsed = parseStoredJson<ActivityLogEntry>(item);
    if (parsed && parsed.id && parsed.summary) {
      logs.push(parsed);
    }
  }

  const rawRecipient = parseStoredJson<ActiveRecipientConfig>(results[6]);
  const recipient: ActiveRecipientConfig =
    rawRecipient &&
    typeof rawRecipient.name === "string" &&
    rawRecipient.name.trim().length > 0 &&
    typeof rawRecipient.email === "string" &&
    rawRecipient.email.trim().length > 0
      ? (() => {
          const whatsapp = normalizeStoredWhatsApp(rawRecipient.whatsapp);
          const channel = normalizeStoredChannel(rawRecipient.channel);
          return {
            name: rawRecipient.name.trim(),
            email: rawRecipient.email.trim().toLowerCase(),
            ...(whatsapp ? { whatsapp } : {}),
            channel,
            updatedAt: typeof rawRecipient.updatedAt === "string" ? rawRecipient.updatedAt : "",
          };
        })()
      : {
          name: env.PARTNER_NAME,
          email: env.PARTNER_EMAIL,
          channel: "email",
          updatedAt: "",
        };

  const rawMsg = parseStoredJson<CustomMessageConfig>(results[7]);
  let customMessage: CustomMessageConfig | null = null;
  if (rawMsg && typeof rawMsg.message === "string" && rawMsg.message.trim().length > 0) {
    const scope: CustomMessageScope = rawMsg.scope === "always" ? "always" : "today_only";
    if (scope === "always" || rawMsg.activeDate === todayWib) {
      customMessage = {
        message: rawMsg.message.trim(),
        scope,
        ...(rawMsg.activeDate ? { activeDate: rawMsg.activeDate } : {}),
        updatedAt: typeof rawMsg.updatedAt === "string" ? rawMsg.updatedAt : "",
      };
    }
  }

  const rawOffDays =
    results[8] && typeof results[8] === "object"
      ? (results[8] as Record<string, unknown>)
      : null;
  const pastOffFields: string[] = [];
  const upcomingOffDays: OffDayEntry[] = [];
  if (rawOffDays) {
    for (const [field, value] of Object.entries(rawOffDays)) {
      const parsed = parseStoredJson<OffDayEntry>(value);
      const entryDate = parsed?.date && isValidYmdDate(parsed.date) ? parsed.date : field;
      if (!isValidYmdDate(entryDate) || entryDate < todayWib) {
        pastOffFields.push(field);
        continue;
      }
      upcomingOffDays.push({
        date: entryDate,
        ...(parsed?.note?.trim() ? { note: parsed.note.trim() } : {}),
        createdAt: typeof parsed?.createdAt === "string" ? parsed.createdAt : "",
      });
    }
    upcomingOffDays.sort((a, b) => a.date.localeCompare(b.date));
    if (pastOffFields.length > 0) {
      await redis.hdel(REDIS_KEYS.botOffDays, ...pastOffFields);
    }
  }

  const rawSchedule = parseStoredJson<Partial<AttendanceScheduleConfig>>(results[9]);
  const schedule: AttendanceScheduleConfig = rawSchedule
    ? {
        morning: sanitizeStageConfig(rawSchedule.morning, DEFAULT_ATTENDANCE_SCHEDULE.morning),
        afternoon: sanitizeStageConfig(rawSchedule.afternoon, DEFAULT_ATTENDANCE_SCHEDULE.afternoon),
        urgent: sanitizeStageConfig(rawSchedule.urgent, DEFAULT_ATTENDANCE_SCHEDULE.urgent),
        updatedAt: typeof rawSchedule.updatedAt === "string" ? rawSchedule.updatedAt : "",
      }
    : {
        morning: { ...DEFAULT_ATTENDANCE_SCHEDULE.morning },
        afternoon: { ...DEFAULT_ATTENDANCE_SCHEDULE.afternoon },
        urgent: { ...DEFAULT_ATTENDANCE_SCHEDULE.urgent },
        updatedAt: "",
      };

  const rawVersion = results[10];
  let version =
    rawVersion !== null && rawVersion !== undefined && String(rawVersion).trim().length > 0
      ? String(rawVersion)
      : "";
  if (!version) {
    version = generateVersionToken();
    await redis.set(REDIS_KEYS.dashboardVersion, version);
  }

  const rawSender = parseStoredJson<ActiveSenderConfig>(results[11]);
  const senderName =
    rawSender && typeof rawSender.name === "string" && rawSender.name.trim().length > 0
      ? sanitizeSenderDisplayName(rawSender.name, env.SENDER_NAME)
      : sanitizeSenderDisplayName(env.SENDER_NAME);

  const rawPinConfig = parseStoredJson<ActivePinConfig>(results[12]);
  const hasCustomPin = Boolean(
    rawPinConfig &&
      typeof rawPinConfig.hash === "string" &&
      rawPinConfig.hash.startsWith("scrypt$") &&
      rawPinConfig.length === 6,
  );

  const cronHealth = buildCronHealthSummary(results[13]);
  const icsConfig = sanitizeAttendanceIcsConfig(
    parseStoredJson<Partial<AttendanceIcsConfig>>(results[14]),
  );
  const healthLastError = parseBotHealthError(results[15]);
  const weeklyOffDays = parseWeeklyOffDaysRaw(results[16]);

  const rawOverrides =
    results[17] && typeof results[17] === "object"
      ? (results[17] as Record<string, unknown>)
      : null;
  const pastOverrideFields: string[] = [];
  const activeOverrideDates: string[] = [];
  if (rawOverrides) {
    for (const [field] of Object.entries(rawOverrides)) {
      if (!isValidYmdDate(field) || field < todayWib) {
        pastOverrideFields.push(field);
        continue;
      }
      activeOverrideDates.push(field);
    }
    activeOverrideDates.sort();
    if (pastOverrideFields.length > 0) {
      await redis.hdel(REDIS_KEYS.botActiveOverrides, ...pastOverrideFields);
    }
  }

  const partnerBotEnabled = parsePartnerBotEnabledRaw(results[18]);

  return {
    attendance,
    sentMap,
    pauseConfig,
    logs,
    recipient,
    senderName,
    pinMigrationRecommended: !hasCustomPin,
    customMessage,
    upcomingOffDays,
    weeklyOffDays,
    activeOverrideDates,
    schedule,
    icsConfig,
    healthLastError,
    cronHealth,
    partnerBotEnabled,
    version,
  };
}

export async function listFriendContacts(): Promise<FriendContact[]> {
  const redis = getRedis();
  const rawHash = await redis.hgetall<Record<string, unknown>>(REDIS_KEYS.friendContacts);
  if (!rawHash) {
    return [];
  }

  const contacts: FriendContact[] = [];
  for (const value of Object.values(rawHash)) {
    const parsed = parseStoredJson<FriendContact>(value);
    if (parsed && parsed.id && parsed.email) {
      contacts.push(parsed);
    }
  }

  return contacts.sort((a, b) => {
    const groupCmp = a.group.localeCompare(b.group, "id");
    if (groupCmp !== 0) {
      return groupCmp;
    }
    return a.name.localeCompare(b.name, "id");
  });
}

export async function getFriendContactById(id: string): Promise<FriendContact | null> {
  const redis = getRedis();
  const raw = await redis.hget(REDIS_KEYS.friendContacts, id);
  const parsed = parseStoredJson<FriendContact>(raw);
  if (!parsed || !parsed.id || !parsed.email) {
    return null;
  }
  return parsed;
}

export async function createFriendContact(input: {
  name: string;
  email: string;
  whatsapp?: string;
  group: string;
}): Promise<FriendContact> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await listFriendContacts();
  if (existing.some((item) => item.email.toLowerCase() === normalizedEmail)) {
    throw new Error("DUPLICATE_CONTACT_EMAIL");
  }

  const whatsapp = normalizeStoredWhatsApp(input.whatsapp);
  const contact: FriendContact = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    email: normalizedEmail,
    ...(whatsapp ? { whatsapp } : {}),
    group: input.group.trim() || "Umum",
    createdAt: getNowWibIso(),
  };

  const redis = getRedis();
  await redis.hset(REDIS_KEYS.friendContacts, {
    [contact.id]: JSON.stringify(contact),
  });

  return contact;
}

export async function updateFriendContact(
  id: string,
  input: { name?: string; email?: string; whatsapp?: string; group?: string },
): Promise<FriendContact | null> {
  const current = await getFriendContactById(id);
  if (!current) {
    return null;
  }

  const nextEmail = input.email ? input.email.trim().toLowerCase() : current.email;
  if (nextEmail !== current.email.toLowerCase()) {
    const allContacts = await listFriendContacts();
    if (allContacts.some((item) => item.id !== id && item.email.toLowerCase() === nextEmail)) {
      throw new Error("DUPLICATE_CONTACT_EMAIL");
    }
  }

  const nextWhatsapp =
    input.whatsapp !== undefined
      ? normalizeStoredWhatsApp(input.whatsapp)
      : normalizeStoredWhatsApp(current.whatsapp);

  const updated: FriendContact = {
    ...current,
    name: input.name !== undefined ? input.name.trim() : current.name,
    email: nextEmail,
    ...(nextWhatsapp ? { whatsapp: nextWhatsapp } : {}),
    group: input.group !== undefined ? input.group.trim() || "Umum" : current.group,
  };
  if (!nextWhatsapp) {
    delete updated.whatsapp;
  }

  const redis = getRedis();
  await redis.hset(REDIS_KEYS.friendContacts, {
    [id]: JSON.stringify(updated),
  });

  return updated;
}

export async function deleteFriendContact(id: string): Promise<boolean> {
  const redis = getRedis();
  const removed = await redis.hdel(REDIS_KEYS.friendContacts, id);
  return removed > 0;
}

export async function appendActivityLog(input: {
  type: ActivityLogType;
  summary: string;
  result: ActivityLogResult;
}): Promise<ActivityLogEntry> {
  const entry: ActivityLogEntry = {
    id: crypto.randomUUID(),
    timestamp: getNowWibIso(),
    type: input.type,
    summary: input.summary,
    result: input.result,
  };

  const redis = getRedis();
  const pipeline = redis.pipeline();
  pipeline.lpush(REDIS_KEYS.activityLogs, JSON.stringify(entry));
  pipeline.ltrim(REDIS_KEYS.activityLogs, 0, ACTIVITY_LOG_MAX_ENTRIES - 1);
  pipeline.set(REDIS_KEYS.dashboardVersion, generateVersionToken());
  await pipeline.exec();

  return entry;
}

export async function getRecentActivityLogs(limit = 15): Promise<ActivityLogEntry[]> {
  const redis = getRedis();
  const safeLimit = Math.max(1, Math.min(limit, ACTIVITY_LOG_MAX_ENTRIES));
  const rawItems = await redis.lrange(REDIS_KEYS.activityLogs, 0, safeLimit - 1);

  const logs: ActivityLogEntry[] = [];
  for (const item of rawItems) {
    const parsed = parseStoredJson<ActivityLogEntry>(item);
    if (parsed && parsed.id && parsed.summary) {
      logs.push(parsed);
    }
  }
  return logs;
}

export interface RateLimitState {
  blocked: boolean;
  attempts: number;
  remainingAttempts: number;
}

export async function getLoginRateLimitState(ipHash: string): Promise<RateLimitState> {
  const redis = getRedis();
  const raw = await redis.get<number | string>(REDIS_KEYS.authRateLimit(ipHash));
  const attempts = Number(raw ?? 0);
  const safeAttempts = Number.isFinite(attempts) && attempts > 0 ? attempts : 0;

  return {
    blocked: safeAttempts >= AUTH_RATELIMIT_MAX_ATTEMPTS,
    attempts: safeAttempts,
    remainingAttempts: Math.max(0, AUTH_RATELIMIT_MAX_ATTEMPTS - safeAttempts),
  };
}

export async function recordFailedLoginAttempt(ipHash: string): Promise<RateLimitState> {
  const redis = getRedis();
  const key = REDIS_KEYS.authRateLimit(ipHash);
  const attempts = await redis.incr(key);

  if (attempts === 1) {
    await redis.expire(key, AUTH_RATELIMIT_TTL_SECONDS);
  }

  return {
    blocked: attempts >= AUTH_RATELIMIT_MAX_ATTEMPTS,
    attempts,
    remainingAttempts: Math.max(0, AUTH_RATELIMIT_MAX_ATTEMPTS - attempts),
  };
}

export async function clearLoginRateLimit(ipHash: string): Promise<void> {
  const redis = getRedis();
  await redis.del(REDIS_KEYS.authRateLimit(ipHash));
}

export async function getActivePinConfig(): Promise<ActivePinConfig | null> {
  const redis = getRedis();
  const parsed = parseStoredJson<ActivePinConfig>(await redis.get(REDIS_KEYS.authPinConfig));
  if (parsed && typeof parsed.hash === "string" && parsed.hash.startsWith("scrypt$") && parsed.length === 6) {
    return parsed;
  }
  return null;
}

export async function verifyActivePin(inputPin: string): Promise<{
  valid: boolean;
  usesCustomPin: boolean;
}> {
  const activeConfig = await getActivePinConfig();
  if (activeConfig) {
    const valid = /^\d{6}$/.test(inputPin) && verifyPinScrypt(inputPin, activeConfig.hash);
    return { valid, usesCustomPin: true };
  }
  return {
    valid: verifyPin(inputPin),
    usesCustomPin: false,
  };
}

export async function getSessionVersion(): Promise<string> {
  const redis = getRedis();
  const raw = await redis.get<string | number>(REDIS_KEYS.authSessionVersion);
  if (raw !== null && raw !== undefined && String(raw).trim().length > 0) {
    return String(raw).trim();
  }
  return "1";
}

export async function rotateSessionVersion(): Promise<string> {
  const nextVersion = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
  const redis = getRedis();
  await redis.set(REDIS_KEYS.authSessionVersion, nextVersion);
  return nextVersion;
}

export async function setActivePinConfig(
  newPin: string,
  logType: "pin_updated" | "pin_reset" = "pin_updated",
): Promise<{ sessionVersion: string; updatedAt: string }> {
  const updatedAt = getNowWibIso();
  const config: ActivePinConfig = {
    hash: hashPinScrypt(newPin),
    length: 6,
    updatedAt,
  };
  const nextSessionVersion = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;

  const redis = getRedis();
  const pipeline = redis.pipeline();
  pipeline.set(REDIS_KEYS.authPinConfig, JSON.stringify(config));
  pipeline.set(REDIS_KEYS.authSessionVersion, nextSessionVersion);
  await pipeline.exec();

  await appendActivityLog({
    type: logType,
    summary:
      logType === "pin_reset"
        ? "PIN akses dashboard berhasil di-reset melalui verifikasi OTP email."
        : "PIN akses dashboard berhasil diperbarui ke PIN 6 digit baru.",
    result: "success",
  });

  return { sessionVersion: nextSessionVersion, updatedAt };
}

export async function getOtpRateLimitState(
  purpose: OtpPurpose,
  ipHash: string,
): Promise<{
  blocked: boolean;
  requests: number;
  remainingRequests: number;
}> {
  const redis = getRedis();
  const raw = await redis.get<number | string>(REDIS_KEYS.authPurposeRateLimit(purpose, ipHash));
  const requests = Number(raw ?? 0);
  const safeRequests = Number.isFinite(requests) && requests > 0 ? requests : 0;

  return {
    blocked: safeRequests >= AUTH_OTP_RATELIMIT_MAX_REQUESTS,
    requests: safeRequests,
    remainingRequests: Math.max(0, AUTH_OTP_RATELIMIT_MAX_REQUESTS - safeRequests),
  };
}

export async function recordOtpRequest(purpose: OtpPurpose, ipHash: string): Promise<void> {
  const redis = getRedis();
  const key = REDIS_KEYS.authPurposeRateLimit(purpose, ipHash);
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, AUTH_OTP_RATELIMIT_TTL_SECONDS);
  }
}

export async function getOtpCooldownRemaining(purpose: OtpPurpose): Promise<number> {
  const redis = getRedis();
  const ttl = await redis.ttl(REDIS_KEYS.authPurposeCooldown(purpose));
  return typeof ttl === "number" && ttl > 0 ? ttl : 0;
}

export async function setOtpCooldown(purpose: OtpPurpose): Promise<void> {
  const redis = getRedis();
  await redis.set(REDIS_KEYS.authPurposeCooldown(purpose), "1", {
    ex: AUTH_OTP_COOLDOWN_SECONDS,
  });
}

export async function clearOtpCooldown(purpose: OtpPurpose): Promise<void> {
  const redis = getRedis();
  await redis.del(REDIS_KEYS.authPurposeCooldown(purpose));
}

export async function savePurposeOtp(
  purpose: OtpPurpose,
  otpHash: string,
  salt: string,
): Promise<void> {
  const record: ResetOtpRecord = {
    otpHash,
    salt,
    attempts: 0,
    createdAt: getNowWibIso(),
  };
  const redis = getRedis();
  const pipeline = redis.pipeline();
  pipeline.set(REDIS_KEYS.authPurposeOtp(purpose), JSON.stringify(record), {
    ex: AUTH_OTP_TTL_SECONDS,
  });
  // Hapus tiket verifikasi lama agar permintaan OTP baru selalu memulai dari awal.
  pipeline.del(REDIS_KEYS.authPurposeTicket(purpose));
  await pipeline.exec();
}

export async function getPurposeOtp(purpose: OtpPurpose): Promise<ResetOtpRecord | null> {
  const redis = getRedis();
  const parsed = parseStoredJson<ResetOtpRecord>(await redis.get(REDIS_KEYS.authPurposeOtp(purpose)));
  if (
    parsed &&
    typeof parsed.otpHash === "string" &&
    typeof parsed.salt === "string" &&
    typeof parsed.attempts === "number"
  ) {
    return parsed;
  }
  return null;
}

export async function incrementPurposeOtpAttempts(
  purpose: OtpPurpose,
  current: ResetOtpRecord,
): Promise<{
  exhausted: boolean;
  remainingAttempts: number;
}> {
  const nextAttempts = current.attempts + 1;
  const redis = getRedis();
  const otpKey = REDIS_KEYS.authPurposeOtp(purpose);

  if (nextAttempts >= AUTH_OTP_MAX_ATTEMPTS) {
    await redis.del(otpKey);
    return { exhausted: true, remainingAttempts: 0 };
  }

  const remainingTtl = await redis.ttl(otpKey);
  const ex = typeof remainingTtl === "number" && remainingTtl > 10 ? remainingTtl : 60;
  await redis.set(otpKey, JSON.stringify({ ...current, attempts: nextAttempts }), { ex });

  return {
    exhausted: false,
    remainingAttempts: Math.max(0, AUTH_OTP_MAX_ATTEMPTS - nextAttempts),
  };
}

export async function deletePurposeOtp(purpose: OtpPurpose): Promise<void> {
  const redis = getRedis();
  await redis.del(REDIS_KEYS.authPurposeOtp(purpose));
}

export async function issueVerificationTicket(purpose: OtpPurpose): Promise<{
  verificationToken: string;
  expiresInSeconds: number;
  expiresAt: string;
}> {
  const verificationToken = generateVerificationToken();
  const salt = crypto.randomBytes(16).toString("hex");
  const ticketHash = hashPurposeToken(purpose, verificationToken, salt);
  const nowMs = Date.now();
  const verifiedAt = getNowWibIso(new Date(nowMs));
  const expiresAt = getNowWibIso(new Date(nowMs + AUTH_TICKET_TTL_SECONDS * 1000));

  const record: VerificationTicketRecord = {
    ticketHash,
    salt,
    verifiedAt,
    expiresAt,
  };

  const redis = getRedis();
  const pipeline = redis.pipeline();
  pipeline.del(REDIS_KEYS.authPurposeOtp(purpose));
  pipeline.set(REDIS_KEYS.authPurposeTicket(purpose), JSON.stringify(record), {
    ex: AUTH_TICKET_TTL_SECONDS,
  });
  await pipeline.exec();

  return {
    verificationToken,
    expiresInSeconds: AUTH_TICKET_TTL_SECONDS,
    expiresAt,
  };
}

export async function verifyVerificationTicket(
  purpose: OtpPurpose,
  token: string,
): Promise<boolean> {
  const redis = getRedis();
  const ticketKey = REDIS_KEYS.authPurposeTicket(purpose);
  const parsed = parseStoredJson<VerificationTicketRecord>(await redis.get(ticketKey));
  if (
    !parsed ||
    typeof parsed.ticketHash !== "string" ||
    typeof parsed.salt !== "string"
  ) {
    return false;
  }

  return verifyPurposeToken(purpose, token, parsed.salt, parsed.ticketHash);
}

export async function deleteVerificationTicket(purpose: OtpPurpose): Promise<boolean> {
  const redis = getRedis();
  const deleted = await redis.del(REDIS_KEYS.authPurposeTicket(purpose));
  return Number(deleted) > 0;
}

export async function consumeVerificationTicket(
  purpose: OtpPurpose,
  token: string,
): Promise<boolean> {
  const valid = await verifyVerificationTicket(purpose, token);
  if (!valid) {
    return false;
  }

  // Tiket bersifat single-use: hapus secara atomik dan pastikan tepat satu pemanggil yang mengonsumsinya.
  return deleteVerificationTicket(purpose);
}
