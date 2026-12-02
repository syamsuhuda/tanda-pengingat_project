import { getAppBaseUrl } from "./env";
import { computeShiftCounts, type ScheduleDayEntry, type ScheduleProfile } from "./schedule-schema";
import { formatMonthIndonesian, getScheduleMonth, getScheduleProfile } from "./schedule-store";
import { createScheduleAccessToken } from "./security";
import {
  confirmAttendanceForToday,
  getPartnerBotEnabled,
  getTodayAttendanceSummary,
  setPartnerBotEnabled,
} from "./store";
import {
  formatIsoToWibTime,
  formatWibDateCompactIndonesian,
  formatWibDateIndonesian,
  getTodayWibDate,
  shiftYmdDate,
} from "./timezone";

export type WaSenderRole = "partner" | "owner";

export type WaIntentType =
  | "bot_toggle"
  | "bot_status"
  | "bot_paused"
  | "owner_attendance_blocked"
  | "attendance_status"
  | "attendance_confirm"
  | "schedule_today"
  | "schedule_tomorrow"
  | "schedule_day_after"
  | "schedule_week"
  | "schedule_off_days"
  | "schedule_month"
  | "thanks_or_ack"
  | "fallback";

export interface WaIntentResult {
  intent: WaIntentType;
  ignored?: boolean;
  replyText: string | null;
}

const NEGATION_OR_QUESTION_REGEX =
  /\b(belum|blm|gak|ga|nggak|enggak|tidak|tdk|bukan|jangan|jgn|lupa|nanti|ntar|bentar|sebentar|besok|lusa|kapan|gimana)\b|\?/i;

const CONFIRM_PHRASES = new Set([
  "udah",
  "sudah",
  "hadir",
  "absen",
  "udah absen",
  "sudah absen",
  "aku udah",
  "aku sudah",
  "aku udah absen",
  "aku sudah absen",
  "done",
  "done absen",
  "beres",
  "beres absen",
  "sudah hadir",
  "udah hadir",
]);

const THANKS_PHRASES = new Set([
  "makasih",
  "terima kasih",
  "thanks",
  "tq",
  "oke",
  "ok",
  "siap",
  "sip",
]);

function stripTrailingPunctuation(text: string): string {
  return text.replace(/[.!,~]+$/g, "").trim();
}

function buildScheduleDirectLink(profile: ScheduleProfile, requestOrigin?: string): string {
  const baseUrl = getAppBaseUrl(requestOrigin);
  const token = createScheduleAccessToken(profile.tokenVersion);
  return `${baseUrl}/api/schedule/auth?token=${encodeURIComponent(token)}`;
}

function formatShiftLine(entry: ScheduleDayEntry | undefined, profile: ScheduleProfile): string {
  if (!entry || !entry.shift) {
    return "Belum ada jadwal terisi";
  }
  if (entry.shift === "L") {
    return "*Libur (L)*";
  }
  if (entry.shift === "C") {
    return "*Cuti (C)*";
  }
  const timeCfg = profile.shiftTimes[entry.shift];
  const label = timeCfg ? `${timeCfg.label} (${entry.shift})` : entry.shift;
  const timeRange = timeCfg ? ` · ${timeCfg.start}–${timeCfg.end} WIB` : "";
  return `*${label}*${timeRange}`;
}

async function formatSingleDateScheduleReply(params: {
  targetDateWib: string;
  headingPrefix: string;
  profile: ScheduleProfile;
  requestOrigin?: string;
}): Promise<string> {
  const { targetDateWib, headingPrefix, profile, requestOrigin } = params;
  const monthKey = targetDateWib.slice(0, 7);
  const { record, exists } = await getScheduleMonth(monthKey);

  if (!exists) {
    const link = buildScheduleDirectLink(profile, requestOrigin);
    return `Jadwal dinas bulan ${formatMonthIndonesian(monthKey)} belum diunggah ya.\nBuka tautan ini untuk mengisi atau melihat jadwal:\n${link}`;
  }

  const dayEntry = record.days.find((d) => d.dateWib === targetDateWib);
  const dateLabel = formatWibDateIndonesian(targetDateWib);
  const shiftLine = formatShiftLine(dayEntry, profile);
  const extraLine = dayEntry?.extraRole?.trim()
    ? `\nTugas tambahan: ${dayEntry.extraRole.trim()}`
    : "";

  return `${headingPrefix} (${dateLabel}):\n${shiftLine}${extraLine}`;
}

export async function resolveWhatsAppWebhookIntent(params: {
  text: string;
  role: WaSenderRole;
  requestOrigin?: string;
}): Promise<WaIntentResult> {
  const { role, requestOrigin } = params;
  const normalized = params.text.trim().toLowerCase().replace(/\s+/g, " ");
  const hasJadwalPrefix = /^\/jadwal\b/i.test(normalized);
  const cleaned = normalized.replace(/^\/jadwal\b\s*/i, "").trim();
  const strippedCleaned = stripTrailingPunctuation(cleaned);
  const strippedNormalized = stripTrailingPunctuation(normalized);
  const todayWib = getTodayWibDate();

  // 0A) Perintah Toggle / Status Bot untuk PASANGAN (role === "partner")
  if (role === "partner") {
    if (normalized === "/bot off" || normalized === "/bot mati") {
      await setPartnerBotEnabled(false, "partner_wa");
      return {
        intent: "bot_toggle",
        ignored: false,
        replyText:
          "Auto-reply bot dijeda sementara. Sekarang kamu bisa chat biasa tanpa memicu perintah otomatis.\n\nKetik */bot on* kapan saja jika ingin menyalakan bot lagi.",
      };
    }

    if (normalized === "/bot on" || normalized === "/bot nyala") {
      await setPartnerBotEnabled(true, "partner_wa");
      return {
        intent: "bot_toggle",
        ignored: false,
        replyText:
          "Auto-reply bot sudah aktif kembali! Ketik *menu* untuk melihat daftar perintah jadwal & absen.",
      };
    }

    if (normalized === "/bot status") {
      const enabled = await getPartnerBotEnabled();
      return {
        intent: "bot_status",
        ignored: false,
        replyText: enabled
          ? "Auto-reply bot saat ini sedang *Aktif*.\nKetik */bot off* kapan saja untuk menjeda."
          : "Auto-reply bot saat ini sedang *Dijeda*.\nKetik */bot on* kapan saja untuk menyalakan kembali.",
      };
    }

    // GATE SAAT STATUS OFF: abaikan semua pesan lain dari pasangan tanpa membalas apa pun.
    const partnerBotEnabled = await getPartnerBotEnabled();
    if (!partnerBotEnabled) {
      return {
        intent: "bot_paused",
        ignored: true,
        replyText: null,
      };
    }
  }

  // 0B) Perintah Toggle / Status Bot untuk OWNER (role === "owner", via /jadwal)
  if (role === "owner" && hasJadwalPrefix) {
    if (cleaned === "bot off") {
      await setPartnerBotEnabled(false, "owner_wa");
      return {
        intent: "bot_toggle",
        ignored: false,
        replyText:
          "Auto-reply chat bot WA pasangan dijeda sementara. Pengingat absen harian tetap berjalan normal, dan kamu tetap bisa cek jadwal dengan /jadwal.",
      };
    }

    if (cleaned === "bot on") {
      await setPartnerBotEnabled(true, "owner_wa");
      return {
        intent: "bot_toggle",
        ignored: false,
        replyText: "Auto-reply chat bot WA pasangan sudah diaktifkan kembali!",
      };
    }

    if (cleaned === "bot status") {
      const enabled = await getPartnerBotEnabled();
      return {
        intent: "bot_status",
        ignored: false,
        replyText: enabled
          ? "Auto-reply chat bot WA pasangan saat ini: *Aktif*."
          : "Auto-reply chat bot WA pasangan saat ini: *Dijeda*.",
      };
    }
  }

  // 1) Guard Role Owner untuk Intent Absen (STRICT READ-ONLY SCHEDULE)
  if (
    role === "owner" &&
    /\b(absen|hadir|udah|sudah|done|konfirmasi)\b/i.test(cleaned || normalized)
  ) {
    return {
      intent: "owner_attendance_blocked",
      replyText:
        "Nomor admin hanya untuk mengecek jadwal dinas ya. Konfirmasi absen hanya bisa dilakukan langsung dari nomor penerima.\n\nCoba ketik: /jadwal hari ini, /jadwal besok, /jadwal minggu ini, atau /jadwal libur.",
    };
  }

  // 2) Cek Status Absen (khusus partner)
  if (
    role === "partner" &&
    (/\b(udah absen belum|sudah absen belum|status absen|cek absen)\b/i.test(cleaned) ||
      (/\babsen\b/i.test(cleaned) && NEGATION_OR_QUESTION_REGEX.test(normalized)))
  ) {
    const summary = await getTodayAttendanceSummary(todayWib);
    const dateLabel = formatWibDateIndonesian(todayWib);

    if (summary.attendance) {
      return {
        intent: "attendance_status",
        replyText: `Absen hari ini (${dateLabel}) sudah tercatat hadir jam ${formatIsoToWibTime(summary.attendance.confirmedAt)} ya.`,
      };
    }
    if (summary.offDay.isOff) {
      return {
        intent: "attendance_status",
        replyText: `Hari ini (${dateLabel}) tercatat libur (${summary.offDay.reasonLabel ?? "hari libur"}), jadi tidak ada kewajiban absen ya.`,
      };
    }
    return {
      intent: "attendance_status",
      replyText: `Absen hari ini (${dateLabel}) belum tercatat ya. Kalau sudah absen, tinggal balas "udah absen".`,
    };
  }

  // 3) Konfirmasi Absen (khusus partner, anti-negasi ketat)
  if (
    role === "partner" &&
    !NEGATION_OR_QUESTION_REGEX.test(normalized) &&
    CONFIRM_PHRASES.has(strippedCleaned)
  ) {
    const result = await confirmAttendanceForToday({
      channel: "wa_chat",
      dateWib: todayWib,
    });
    const dateLabel = formatWibDateIndonesian(todayWib);

    if (result.status === "off_day") {
      return {
        intent: "attendance_confirm",
        replyText: `Hari ini (${dateLabel}) tercatat libur (${result.offDay.reasonLabel ?? "hari libur"}), jadi tidak perlu konfirmasi absen ya.`,
      };
    }

    if (result.status === "already_confirmed" && result.record) {
      return {
        intent: "attendance_confirm",
        replyText: `Absen hari ini (${dateLabel}) sudah tercatat sebelumnya jam ${formatIsoToWibTime(result.record.confirmedAt)} ya.`,
      };
    }

    const timeLabel = result.record ? formatIsoToWibTime(result.record.confirmedAt) : "sekarang";
    return {
      intent: "attendance_confirm",
      replyText: `Siap, absen hari ini (${dateLabel}) sudah dicatat jam ${timeLabel}. Pengingat absen berikutnya hari ini otomatis berhenti ya.`,
    };
  }

  // 4) Cek Shift Hari Ini
  if (/\b(hari ini|shift hari ini|dinas hari ini|sekarang|today)\b/i.test(cleaned)) {
    const profile = await getScheduleProfile();
    const replyText = await formatSingleDateScheduleReply({
      targetDateWib: todayWib,
      headingPrefix: "Jadwal hari ini",
      profile,
      requestOrigin,
    });
    return { intent: "schedule_today", replyText };
  }

  // 5) Cek Besok / Lusa
  if (/\bbesok\b/i.test(cleaned)) {
    const profile = await getScheduleProfile();
    const tomorrowWib = shiftYmdDate(todayWib, 1);
    const replyText = await formatSingleDateScheduleReply({
      targetDateWib: tomorrowWib,
      headingPrefix: "Jadwal besok",
      profile,
      requestOrigin,
    });
    return { intent: "schedule_tomorrow", replyText };
  }

  if (/\blusa\b/i.test(cleaned)) {
    const profile = await getScheduleProfile();
    const dayAfterWib = shiftYmdDate(todayWib, 2);
    const replyText = await formatSingleDateScheduleReply({
      targetDateWib: dayAfterWib,
      headingPrefix: "Jadwal lusa",
      profile,
      requestOrigin,
    });
    return { intent: "schedule_day_after", replyText };
  }

  // 6) Cek Jadwal Minggu Ini (7 Hari ke Depan: H+0..H+6)
  if (/\b(minggu ini|pekan ini|7 hari|seminggu|jadwal minggu ini)\b/i.test(cleaned)) {
    const dates = Array.from({ length: 7 }, (_, i) => shiftYmdDate(todayWib, i));
    const uniqueMonths = Array.from(new Set(dates.map((d) => d.slice(0, 7))));

    const [profile, ...monthResults] = await Promise.all([
      getScheduleProfile(),
      ...uniqueMonths.map((m) => getScheduleMonth(m)),
    ]);

    const monthMap = new Map(
      uniqueMonths.map((m, idx) => [m, monthResults[idx]!]),
    );
    const anyExists = monthResults.some((r) => r.exists);

    if (!anyExists) {
      const link = buildScheduleDirectLink(profile, requestOrigin);
      return {
        intent: "schedule_week",
        replyText: `Jadwal dinas minggu ini belum diunggah ya.\nBuka tautan ini untuk mengisi atau melihat jadwal:\n${link}`,
      };
    }

    const lines = dates.map((dateStr) => {
      const monthRes = monthMap.get(dateStr.slice(0, 7));
      const entry = monthRes?.exists
        ? monthRes.record.days.find((d) => d.dateWib === dateStr)
        : undefined;
      const dateShort = formatWibDateCompactIndonesian(dateStr);
      const shiftPart = entry?.shift
        ? entry.shift === "L"
          ? "*Libur (L)*"
          : entry.shift === "C"
            ? "*Cuti (C)*"
            : (() => {
                const cfg = profile.shiftTimes[entry.shift];
                return cfg
                  ? `*${cfg.label} (${entry.shift})* (${cfg.start}–${cfg.end})`
                  : `*${entry.shift}*`;
              })()
        : "Belum diisi";
      const extraPart = entry?.extraRole?.trim() ? ` · ${entry.extraRole.trim()}` : "";
      return `• ${dateShort}: ${shiftPart}${extraPart}`;
    });

    return {
      intent: "schedule_week",
      replyText: `*Jadwal 7 Hari ke Depan:*\n${lines.join("\n")}`,
    };
  }

  // 7) Cek Tanggal Libur Bulan Ini
  if (/\b(libur|kapan libur|tanggal libur|cuti|off)\b/i.test(cleaned)) {
    const currentMonth = todayWib.slice(0, 7);
    const [profile, { record, exists }] = await Promise.all([
      getScheduleProfile(),
      getScheduleMonth(currentMonth),
    ]);

    if (!exists) {
      const link = buildScheduleDirectLink(profile, requestOrigin);
      return {
        intent: "schedule_off_days",
        replyText: `Jadwal dinas bulan ${formatMonthIndonesian(currentMonth)} belum diunggah ya.\nBuka tautan ini untuk melihat atau mengisi jadwal:\n${link}`,
      };
    }

    const offEntries = record.days.filter((d) => d.shift === "L" || d.shift === "C");
    if (offEntries.length === 0) {
      return {
        intent: "schedule_off_days",
        replyText: `Belum ada tanggal Libur (L) atau Cuti (C) tercatat pada jadwal ${formatMonthIndonesian(currentMonth)}.`,
      };
    }

    const listLines = offEntries.map(
      (d) => `• ${formatWibDateCompactIndonesian(d.dateWib)} (${d.shift})`,
    );

    return {
      intent: "schedule_off_days",
      replyText: `*Daftar Libur/Cuti ${formatMonthIndonesian(currentMonth)} (${offEntries.length} hari):*\n${listLines.join("\n")}`,
    };
  }

  // 8) Ringkasan Bulan & Menu Bantuan
  if (
    (role === "owner" && hasJadwalPrefix && cleaned === "") ||
    /\b(jadwal|bulan ini|rekap|menu|bantuan|help|info|link)\b/i.test(cleaned) ||
    (hasJadwalPrefix && cleaned === "")
  ) {
    const currentMonth = todayWib.slice(0, 7);
    const [profile, { record, exists }] = await Promise.all([
      getScheduleProfile(),
      getScheduleMonth(currentMonth),
    ]);
    const link = buildScheduleDirectLink(profile, requestOrigin);

    if (!exists) {
      return {
        intent: "schedule_month",
        replyText: `Jadwal dinas bulan ${formatMonthIndonesian(currentMonth)} belum diunggah ya.\nBuka tautan ini untuk mengisi jadwal:\n${link}`,
      };
    }

    const counts = computeShiftCounts(record.days);
    const todayEntry = record.days.find((d) => d.dateWib === todayWib);
    const todayText = formatShiftLine(todayEntry, profile);
    const extraTotals = [
      counts.T > 0 ? `Tanggung (T): ${counts.T}` : null,
      counts.MN > 0 ? `Malam Khusus (MN): ${counts.MN}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    return {
      intent: "schedule_month",
      replyText: [
        `*Rekap Jadwal ${formatMonthIndonesian(currentMonth)}*`,
        `Hari ini: ${todayText}`,
        "",
        `Pagi (P): ${counts.P} · Siang (S): ${counts.S} · Malam (M): ${counts.M}`,
        `Libur (L): ${counts.L} · Cuti (C): ${counts.C}${extraTotals ? `\n${extraTotals}` : ""}`,
        "",
        `Buka kalender lengkap:\n${link}`,
      ].join("\n"),
    };
  }

  // 9) Sapaan / Ucapan Terima Kasih Singkat
  if (THANKS_PHRASES.has(strippedNormalized) || THANKS_PHRASES.has(strippedCleaned)) {
    return {
      intent: "thanks_or_ack",
      replyText: "Sama-sama, semangat ya!",
    };
  }

  // 10) Fallback
  if (role === "owner") {
    return {
      intent: "fallback",
      replyText:
        "Kata kunci cek jadwal (mode admin):\n• /jadwal hari ini\n• /jadwal besok\n• /jadwal lusa\n• /jadwal minggu ini\n• /jadwal libur\n• /jadwal (rekap bulan & link)",
    };
  }

  return {
    intent: "fallback",
    replyText:
      "Bisa pakai kata kunci ini ya:\n• *udah absen* (catat hadir hari ini)\n• *hari ini* / *besok* / *lusa*\n• *minggu ini* (7 hari ke depan)\n• *libur* (daftar libur bulan ini)\n• *jadwal* (rekap & link kalender)\n• */bot off* — jeda auto-reply sementara",
  };
}
