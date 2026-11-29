import {
  formatWibDateIndonesian,
  formatWibDateShortIndonesian,
  getNowWibTimeLabel,
  getWibDayPeriod,
} from "./timezone";
import type { AttendanceStage } from "./types";

export type AttendanceCopySlot = AttendanceStage | "manual";

const STAGE_ROTATION_OFFSET: Record<AttendanceCopySlot, number> = {
  morning: 0,
  afternoon: 3,
  urgent: 6,
  manual: 1,
};

const OPENING_CLAUSES: Record<AttendanceCopySlot, readonly string[]> = {
  morning: [
    "jangan lupa absen dulu ya hari ini.",
    "sempetin absen dulu ya buat hari ini.",
    "absen dulu ya sebelum mulai sibuk.",
    "cuma mau ngingetin, jangan sampai lupa absen hari ini ya.",
    "yuk absen dulu hari ini biar nanti nggak kelupaan.",
    "sebelum mulai aktivitas, absen dulu bentar ya.",
    "jangan kelewat absennya ya buat hari ini.",
    "absen dulu yuk biar tenang seharian.",
    "mumpung baru mulai hari, jangan lupa absen dulu ya.",
    "inget absen hari ini ya, biar nanti nggak kelewat.",
  ],
  afternoon: [
    "mumpung masih sempet, yuk absen dulu buat hari ini ya.",
    "udah sempet absen belum hari ini?",
    "ngingetin lagi ya, kayaknya absen hari ini belum masuk.",
    "kalau lagi senggang bentar, jangan lupa absen hari ini ya.",
    "takutnya tadi kelupaan, absen hari ini belum keisi nih.",
    "ngingetin pelan-pelan ya, absen hari ini masih kosong nih.",
    "lagi istirahat sebentar nggak? Jangan lupa absen hari ini ya.",
    "absennya hari ini udah belum? Kalau belum, sempetin bentar ya.",
    "mumpung inget nih, jangan sampai kelewat absen hari ini ya.",
    "barangkali tadi lagi sibuk banget, absen hari ini belum masuk loh.",
  ],
  urgent: [
    "absen hari ini masih belum masuk nih, disempetin bentar ya.",
    "sebelum istirahat, jangan lupa absen dulu ya buat hari ini.",
    "ngingetin terakhir buat hari ini ya, absennya belum masuk nih.",
    "mumpung belum ganti hari, yuk absen dulu bentar ya.",
    "takutnya ketiduran nanti kelupaan, absen hari ini belum keisi nih.",
    "bentar lagi ganti hari nih, jangan sampai kelewat absennya ya.",
    "absennya hari ini masih belum masuk nih, yuk diberesin bentar ya.",
    "sebelum tidur, cek absen hari ini dulu ya, kayaknya masih kosong.",
    "jangan lupa absen dulu sebelum beneran istirahat ya.",
    "jangan sampai lupa absen buat hari ini ya, tinggal sebentar lagi soalnya.",
  ],
  manual: [
    "jangan lupa absen hari ini ya.",
    "udah sempet absen belum buat hari ini?",
    "ngingetin absen hari ini ya, takutnya kelupaan.",
    "kalau lagi senggang, sempetin absen dulu ya.",
    "yuk absen dulu buat hari ini biar aman.",
    "absen hari ini jangan sampai kelewat ya.",
    "cek absen hari ini dulu yuk, udah keisi belum?",
    "mumpung sempet, absen dulu bentar ya hari ini.",
    "cuma mau ngingetin absen hari ini ya.",
    "jangan lupa isi absennya buat hari ini ya.",
  ],
};

export function getDailyVariantIndex(dateWib: string, total: number, offset = 0): number {
  if (total <= 0) return 0;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateWib.trim());
  if (!match) return 0;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return 0;
  }

  const dayNumber = Math.floor(parsed.getTime() / 86_400_000);
  return (((dayNumber + offset) % total) + total) % total;
}

export function resolveAttendanceTimeLabel(
  stage: AttendanceCopySlot,
  scheduledTimeWib?: string,
): string {
  const explicit = scheduledTimeWib?.trim();
  if (explicit) {
    return explicit;
  }

  switch (stage) {
    case "morning":
      return "09:00 WIB";
    case "afternoon":
      return "15:00 WIB";
    case "urgent":
      return "20:30 WIB";
    case "manual":
      return getNowWibTimeLabel();
  }
}

export function resolveWibTimeGreeting(timeLabel: string): string {
  const period = getWibDayPeriod(timeLabel);
  return period.charAt(0).toUpperCase() + period.slice(1);
}

export function getAttendanceBodyText(params: {
  stage: AttendanceCopySlot;
  dateLong: string;
  includeDateInBody: boolean;
}): string {
  const { stage, dateLong, includeDateInBody } = params;

  switch (stage) {
    case "morning":
      return includeDateInBody
        ? `Hari ini ${dateLong}. Kalau udah absen, langsung pencet tombol di bawah ya biar aku tahu dan nggak kirim pengingat lagi nanti.`
        : "Kalau udah absen, langsung pencet tombol di bawah ya biar aku tahu dan nggak kirim pengingat lagi nanti.";
    case "afternoon":
      return includeDateInBody
        ? `Ngingetin lagi buat hari ini (${dateLong}), takutnya kelupaan pas lagi sibuk. Kalau udah absen, tinggal pencet tombol di bawah ya biar hari ini nggak dikirim pengingat lagi.`
        : "Ngingetin lagi buat hari ini, takutnya kelupaan pas lagi sibuk. Kalau udah absen, tinggal pencet tombol di bawah ya biar hari ini nggak dikirim pengingat lagi.";
    case "urgent":
      return includeDateInBody
        ? `Ini pengingat terakhir buat hari ini (${dateLong}). Kalau belum absen, yuk sempetin sebentar sekarang. Kalau ternyata udah, tinggal pencet tombol di bawah ya.`
        : "Ini pengingat terakhir buat hari ini. Kalau belum absen, yuk sempetin sebentar sekarang. Kalau ternyata udah, tinggal pencet tombol di bawah ya.";
    case "manual":
      return includeDateInBody
        ? `Ngingetin buat absen hari ini (${dateLong}). Kalau udah beres, pencet tombol di bawah ya.`
        : "Ngingetin buat absen hari ini. Kalau udah beres, pencet tombol di bawah ya.";
  }
}

export function buildAttendanceSharedCopy(params: {
  stage: AttendanceCopySlot;
  dateWib: string;
  recipientName: string;
  scheduledTimeWib?: string;
  includeDateInBody: boolean;
}) {
  const dateLong = formatWibDateIndonesian(params.dateWib);
  const dateShort = formatWibDateShortIndonesian(params.dateWib);
  const timeLabel = resolveAttendanceTimeLabel(params.stage, params.scheduledTimeWib);
  const timeGreeting = resolveWibTimeGreeting(timeLabel);
  const recipientName = params.recipientName.trim() || "kamu";

  const clauses = OPENING_CLAUSES[params.stage];
  const variantIdx = getDailyVariantIndex(
    params.dateWib,
    clauses.length,
    STAGE_ROTATION_OFFSET[params.stage],
  );
  const openingClause = clauses[variantIdx] ?? clauses[0]!;

  const bodyText = getAttendanceBodyText({
    stage: params.stage,
    dateLong,
    includeDateInBody: params.includeDateInBody,
  });

  return {
    dateLong,
    dateShort,
    timeLabel,
    timeGreeting,
    recipientName,
    openingClause,
    emailHeading: `${timeGreeting} ${recipientName}. ${openingClause}`,
    whatsappGreetingLine: `${timeGreeting} *${recipientName}*. ${openingClause}`,
    bodyText,
  };
}
