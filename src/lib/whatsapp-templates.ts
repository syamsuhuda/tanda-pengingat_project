import {
  DEFAULT_CATEGORY_BY_MODE,
  generateItineraryIntroMessage,
  normalizeItineraryMode,
} from "./itinerary-copy";
import { formatWibDateIndonesian } from "./timezone";
import type {
  AttendanceStage,
  ItineraryMessageTone,
  ItineraryRecipientMode,
  ItinerarySessionInput,
} from "./types";

interface AttendanceCopyVariant {
  greeting: string;
  body: string;
}

const SECTION_DIVIDER = "──────────────";

const STAGE_CTA_LINE: Record<AttendanceStage | "manual", string> = {
  morning: "Kalau udah absen, klik di sini ya:",
  afternoon: "Kalau lagi senggang, klik di sini ya buat konfirmasi:",
  urgent: "Klik di sini ya kalau udah absen:",
  manual: "Kalau udah absen, klik di sini ya:",
};

const STAGE_OFFSET: Record<AttendanceStage, number> = {
  morning: 0,
  afternoon: 2,
  urgent: 4,
};

function getDailyVariantIndex(dateWib: string, total: number, offset = 0): number {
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

function getAttendanceCopyVariant(
  stage: AttendanceStage | "manual",
  recipientName: string,
  dateWib: string,
): AttendanceCopyVariant {
  const name = recipientName.trim() || "kamu";

  if (stage === "manual") {
    return {
      greeting: `Hai *${name}*,`,
      body: "Jangan lupa absen hari ini ya.",
    };
  }

  const variantsByStage: Record<AttendanceStage, AttendanceCopyVariant[]> = {
    morning: [
      {
        greeting: `Pagi *${name}*,`,
        body: "Jangan lupa absen dulu ya hari ini.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Selamat pagi, jangan lupa absen hari ini ya sebelum sibuk.",
      },
      {
        greeting: `Pagi *${name}*,`,
        body: "Sempetin absen dulu ya buat hari ini.",
      },
      {
        greeting: `Selamat pagi *${name}*,`,
        body: "Cuma mau ngingetin, jangan sampai lupa absen hari ini ya.",
      },
      {
        greeting: `Hai *${name}*,`,
        body: "Pagi! Sebelum mulai aktivitas, absen dulu ya hari ini.",
      },
      {
        greeting: `Pagi *${name}*,`,
        body: "Yuk absen dulu hari ini biar nanti nggak kelupaan.",
      },
    ],
    afternoon: [
      {
        greeting: `Hai *${name}*,`,
        body: "Ngingetin lagi ya, kayaknya absen hari ini belum masuk.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Cuma mau ngecek nih, absen hari ini udah belum ya?",
      },
      {
        greeting: `Hai *${name}*,`,
        body: "Kalau lagi senggang bentar, jangan lupa absen hari ini ya.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Takutnya tadi kelupaan, absen hari ini belum keisi nih.",
      },
      {
        greeting: `Hai *${name}*,`,
        body: "Mumpung masih sempet, yuk absen dulu buat hari ini ya.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Ngingetin pelan-pelan ya, absen hari ini masih kosong nih.",
      },
    ],
    urgent: [
      {
        greeting: `Hai *${name}*,`,
        body: "Udah malam nih tapi absen hari ini masih belum masuk. Disempetin bentar ya.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Sebelum istirahat, jangan lupa absen dulu ya buat hari ini.",
      },
      {
        greeting: `Hai *${name}*,`,
        body: "Ngingetin terakhir hari ini ya, absennya belum masuk nih.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Mumpung belum ganti hari, yuk absen dulu bentar ya.",
      },
      {
        greeting: `Hai *${name}*,`,
        body: "Takutnya ketiduran nanti kelupaan, absen hari ini belum keisi nih.",
      },
      {
        greeting: `Halo *${name}*,`,
        body: "Bentar lagi ganti hari nih, jangan sampai kelewat absennya ya.",
      },
    ],
  };

  const variants = variantsByStage[stage];
  const idx = getDailyVariantIndex(dateWib, variants.length, STAGE_OFFSET[stage]);
  return variants[idx] ?? variants[0]!;
}

function normalizeCustomNote(raw?: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.replace(/\r\n/g, "\n").trim().replace(/\n{3,}/g, "\n\n");
  return normalized.length > 0 ? normalized : null;
}

export function buildAttendanceReminderWhatsApp(params: {
  stage: AttendanceStage | "manual";
  dateWib: string;
  recipientName: string;
  senderName: string;
  confirmUrl: string;
  customMessage?: string | null;
  scheduledTimeWib?: string;
}): string {
  const dateLabel = formatWibDateIndonesian(params.dateWib);
  const { greeting, body } = getAttendanceCopyVariant(
    params.stage,
    params.recipientName,
    params.dateWib,
  );
  const cleanNote = normalizeCustomNote(params.customMessage);
  const cleanSenderName = params.senderName.trim() || "Pengirim";
  const ctaLine = STAGE_CTA_LINE[params.stage];

  const blocks: string[] = [
    `${greeting}\n${body}`,
    `Tanggal: *${dateLabel}*`,
    SECTION_DIVIDER,
  ];

  if (cleanNote) {
    blocks.push(`*Catatan dari ${cleanSenderName}:*\n${cleanNote}`, SECTION_DIVIDER);
  }

  blocks.push(`${ctaLine}\n${params.confirmUrl}`, `— ${cleanSenderName}`);

  return blocks.join("\n\n");
}

export function resolveWhatsAppItineraryIntro(params: {
  mode: ItineraryRecipientMode;
  tone?: ItineraryMessageTone;
  senderName: string;
  recipientName?: string;
  categoryLabel?: string;
  sessionCount: number;
  customIntroMessage?: string;
}): string | undefined {
  const cleanIntro = normalizeCustomNote(params.customIntroMessage);
  if (!cleanIntro) {
    return undefined;
  }

  const normalizedMode = normalizeItineraryMode(params.mode);
  const sender = params.senderName.trim() || "Pengirim";
  const recipient = params.recipientName?.trim() || "kamu";
  const category = params.categoryLabel?.trim() || DEFAULT_CATEGORY_BY_MODE[normalizedMode];

  const autoPresets: string[] = (["formal", "natural", "casual"] as const).map((presetTone) =>
    generateItineraryIntroMessage({
      mode: normalizedMode,
      tone: presetTone,
      senderName: sender,
      recipientName: normalizedMode === "date" ? recipient : undefined,
      categoryLabel: category,
      sessionCount: params.sessionCount,
    }).trim(),
  );

  const isAutoGeneratedPreset =
    autoPresets.includes(cleanIntro) ||
    (params.tone !== "custom" &&
      /(google calendar|simpan ke kalender|menyimpannya ke kalender|menambahkannya ke kalender|event plan|date plan)/i.test(
        cleanIntro,
      ));

  if (!isAutoGeneratedPreset) {
    return cleanIntro;
  }

  if (normalizedMode === "date") {
    return `Hai *${recipient}*, ini rencana jadwal kita. Cek detail waktu dan lokasinya di bawah ya.`;
  }

  return params.sessionCount > 1
    ? `Halo semuanya, *${sender}* membagikan rangkaian ${params.sessionCount} sesi acara. Cek detail waktu dan lokasinya di bawah ya.`
    : `Halo semuanya, *${sender}* membagikan jadwal acara. Cek detail waktu dan lokasinya di bawah ya.`;
}

export function buildItineraryWhatsApp(params: {
  mode: ItineraryRecipientMode;
  subject: string;
  senderName: string;
  recipientName?: string;
  categoryLabel?: string;
  customIntroMessage?: string;
  sessions: ItinerarySessionInput[];
  isGroup?: boolean;
}): string {
  const isGroup = params.isGroup === true;
  const sender = params.senderName.trim() || "Pengirim";
  const greetingName = params.recipientName?.trim() || "teman-teman";
  const cleanSubject = params.subject.trim();
  const firstSessionTitle = params.sessions[0]?.title.trim() ?? "";
  const isDuplicateSubject =
    cleanSubject.length === 0 ||
    (firstSessionTitle.length > 0 &&
      cleanSubject.toLowerCase() === firstSessionTitle.toLowerCase());

  const cleanIntro = normalizeCustomNote(params.customIntroMessage);
  const blocks: string[] = [];

  if (!isDuplicateSubject) {
    blocks.push(`*${cleanSubject}*`);
  }

  if (cleanIntro) {
    blocks.push(cleanIntro);
  } else {
    blocks.push(
      isGroup
        ? `Halo semuanya, berikut jadwal acara dari *${sender}*:`
        : `Halo *${greetingName}*, berikut jadwal acara dari *${sender}*:`,
    );
  }

  blocks.push(SECTION_DIVIDER);

  params.sessions.forEach((session, idx) => {
    const num = params.sessions.length > 1 ? `${idx + 1}. ` : "";
    const dateLabel = formatWibDateIndonesian(session.date);
    const sessionLines: string[] = [
      `*${num}${session.title}*`,
      `Tanggal: ${dateLabel}`,
      `Waktu: ${session.startTime} - ${session.endTime} WIB`,
    ];

    if (session.locationName?.trim()) {
      sessionLines.push(`Lokasi: ${session.locationName.trim()}`);
    }
    if (session.mapsUrl?.trim()) {
      sessionLines.push(`Maps: ${session.mapsUrl.trim()}`);
    }
    if (session.description?.trim()) {
      sessionLines.push(`Catatan: ${session.description.trim()}`);
    }

    blocks.push(sessionLines.join("\n"));
  });

  blocks.push(SECTION_DIVIDER);
  blocks.push(`— ${sender}`);
  return blocks.join("\n\n");
}
