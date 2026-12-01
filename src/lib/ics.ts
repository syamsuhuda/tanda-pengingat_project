import crypto from "node:crypto";
import { sanitizeSenderDisplayName } from "./security";
import {
  addMinutesToHmTime,
  formatUtcDateForIcs,
  resolveWibSessionUtcRange,
  shiftYmdDate,
  WIB_TIMEZONE,
} from "./timezone";
import type { ScheduleDayEntry, ShiftTimesMap } from "./schedule-schema";
import type { RecipientAddress } from "./types";

export function buildAttendanceCalendarSlot(
  dateWib: string,
  startTimeWib: string,
  durationMinutes = 30,
): {
  date: string;
  startTime: string;
  endTime: string;
  dtStartUtc: string;
  dtEndUtc: string;
} {
  const endTime = addMinutesToHmTime(startTimeWib, durationMinutes);
  const range = resolveWibSessionUtcRange(dateWib, startTimeWib, endTime);
  return {
    date: dateWib,
    startTime: startTimeWib,
    endTime,
    dtStartUtc: range.dtStartUtc,
    dtEndUtc: range.dtEndUtc,
  };
}

const MAX_ICS_LINE_OCTETS = 75;

export interface IcsEventInput {
  uidSeed: string;
  uidOverride?: string;
  summary: string;
  date: string;
  startTime: string;
  endTime: string;
  description?: string;
  locationName?: string;
  mapsUrl?: string;
  organizer: {
    name: string;
    email: string;
  };
  attendees: RecipientAddress[];
  alarmMinutes: number;
  dtStamp?: Date;
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

export function escapeIcsParamValue(value: string): string {
  return value
    .replace(/[\r\n\0\x00-\x1F\x7F]+/g, " ")
    .replace(/"/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

// RFC 5545 Section 3.1: batas baris adalah 75 octet UTF-8, dipotong pada batas code point agar karakter multi-byte tidak rusak.
export function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= MAX_ICS_LINE_OCTETS) {
    return line;
  }

  const folded: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const char of line) {
    const charBytes = Buffer.byteLength(char, "utf8");
    if (currentBytes + charBytes > MAX_ICS_LINE_OCTETS && current.length > 0) {
      folded.push(current);
      current = ` ${char}`;
      currentBytes = 1 + charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current.length > 0) {
    folded.push(current);
  }

  return folded.join("\r\n");
}

export function buildDeterministicUid(seed: string): string {
  const hash = crypto.createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 24);
  return `${hash}@pengingat-jadwal.app`;
}

export function buildGoogleCalendarTemplateUrl(params: {
  title: string;
  dtStartUtc: string;
  dtEndUtc: string;
  description?: string;
  locationName?: string;
  mapsUrl?: string;
}): string {
  const detailsParts: string[] = [];
  if (params.description?.trim()) {
    detailsParts.push(params.description.trim());
  }
  if (params.mapsUrl?.trim()) {
    detailsParts.push(`Google Maps: ${params.mapsUrl.trim()}`);
  }

  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: params.title,
    dates: `${params.dtStartUtc}/${params.dtEndUtc}`,
    ctz: WIB_TIMEZONE,
  });

  if (detailsParts.length > 0) {
    query.set("details", detailsParts.join("\n\n"));
  }
  if (params.locationName?.trim()) {
    query.set("location", params.locationName.trim());
  }

  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

export function slugifyIcsFilename(title: string, fallback: string): string {
  const normalized = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${normalized || fallback}.ics`;
}

export function generateIcsCalendar(events: IcsEventInput[]): string {
  if (events.length === 0) {
    throw new Error("Minimal satu event dibutuhkan untuk membuat file ICS.");
  }

  const rawLines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Pengingat Jadwal//Calendar Engine//ID",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    `X-WR-TIMEZONE:${WIB_TIMEZONE}`,
  ];

  for (const event of events) {
    const range = resolveWibSessionUtcRange(event.date, event.startTime, event.endTime);
    const dtStampUtc = formatUtcDateForIcs(event.dtStamp ?? new Date());
    const organizerName = escapeIcsParamValue(sanitizeSenderDisplayName(event.organizer.name));
    const safeAlarmMinutes = Math.max(0, Math.round(event.alarmMinutes));

    const descriptionParts: string[] = [];
    if (event.description?.trim()) {
      descriptionParts.push(event.description.trim());
    }
    if (event.mapsUrl?.trim()) {
      descriptionParts.push(`Google Maps: ${event.mapsUrl.trim()}`);
    }
    const combinedDescription = descriptionParts.join("\n\n");

    const eventUid = event.uidOverride?.trim()
      ? event.uidOverride.trim()
      : buildDeterministicUid(event.uidSeed);

    rawLines.push("BEGIN:VEVENT");
    rawLines.push(`UID:${eventUid}`);
    rawLines.push(`DTSTAMP:${dtStampUtc}`);
    rawLines.push(`DTSTART:${range.dtStartUtc}`);
    rawLines.push(`DTEND:${range.dtEndUtc}`);
    rawLines.push(`SUMMARY:${escapeIcsText(event.summary)}`);

    if (combinedDescription) {
      rawLines.push(`DESCRIPTION:${escapeIcsText(combinedDescription)}`);
    }
    if (event.locationName?.trim()) {
      rawLines.push(`LOCATION:${escapeIcsText(event.locationName.trim())}`);
    }
    if (event.mapsUrl?.trim()) {
      rawLines.push(`URL:${event.mapsUrl.trim()}`);
    }

    rawLines.push(`ORGANIZER;CN="${organizerName}":mailto:${event.organizer.email}`);

    for (const attendee of event.attendees) {
      const cnPart = attendee.name?.trim()
        ? `;CN="${escapeIcsParamValue(attendee.name.trim())}"`
        : "";
      rawLines.push(
        `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE${cnPart}:mailto:${attendee.email}`,
      );
    }

    rawLines.push("STATUS:CONFIRMED");
    rawLines.push("SEQUENCE:0");
    rawLines.push("TRANSP:OPAQUE");
    rawLines.push("BEGIN:VALARM");
    rawLines.push("ACTION:DISPLAY");
    rawLines.push(safeAlarmMinutes === 0 ? "TRIGGER:PT0S" : `TRIGGER:-PT${safeAlarmMinutes}M`);
    rawLines.push(`DESCRIPTION:${escapeIcsText(`Pengingat: ${event.summary}`)}`);
    rawLines.push("END:VALARM");
    rawLines.push("END:VEVENT");
  }

  rawLines.push("END:VCALENDAR");

  const foldedLines = rawLines.map((line) => foldIcsLine(line));
  return `${foldedLines.join("\r\n")}\r\n`;
}

export function generateDutyScheduleIcs(params: {
  month: string;
  days: ScheduleDayEntry[];
  shiftTimes: ShiftTimesMap;
  unitName?: string;
  ownerName?: string;
  includeOff?: boolean;
}): string {
  const { month, days, shiftTimes, unitName, ownerName, includeOff = false } = params;
  const dtStampUtc = formatUtcDateForIcs(new Date());

  const rawLines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Pengingat Jadwal//Duty Schedule//ID",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`Jadwal Dinas ${month}`)}`,
    `X-WR-TIMEZONE:${WIB_TIMEZONE}`,
  ];

  for (const day of days) {
    if (!day.shift) continue;

    if (day.shift === "L" || day.shift === "C") {
      if (!includeOff) continue;

      const label = day.shift === "L" ? "Libur Dinas (L)" : "Cuti Dinas (C)";
      const startDateCompact = day.dateWib.replace(/-/g, "");
      const nextDateCompact = shiftYmdDate(day.dateWib, 1).replace(/-/g, "");
      const uid = buildDeterministicUid(`duty-schedule:${day.dateWib}:${day.shift}`);

      rawLines.push("BEGIN:VEVENT");
      rawLines.push(`UID:${uid}`);
      rawLines.push(`DTSTAMP:${dtStampUtc}`);
      rawLines.push(`DTSTART;VALUE=DATE:${startDateCompact}`);
      rawLines.push(`DTEND;VALUE=DATE:${nextDateCompact}`);
      rawLines.push(`SUMMARY:${escapeIcsText(label)}`);
      if (ownerName?.trim()) {
        rawLines.push(`DESCRIPTION:${escapeIcsText(`Jadwal ${ownerName.trim()}`)}`);
      }
      rawLines.push("STATUS:CONFIRMED");
      rawLines.push("TRANSP:TRANSPARENT");
      rawLines.push("END:VEVENT");
      continue;
    }

    const timeConfig = shiftTimes[day.shift];
    if (!timeConfig) continue;

    // resolveWibSessionUtcRange otomatis menambah +1 hari WIB jika end <= start (shift malam lintas hari).
    const range = resolveWibSessionUtcRange(day.dateWib, timeConfig.start, timeConfig.end);
    const baseSummary = `Dinas ${timeConfig.label} (${day.shift})`;
    const summary = day.extraRole?.trim()
      ? `${baseSummary} · ${day.extraRole.trim()}`
      : baseSummary;
    const uid = buildDeterministicUid(`duty-schedule:${day.dateWib}:${day.shift}`);

    const descParts: string[] = [`Shift: ${timeConfig.label} (${timeConfig.start}–${timeConfig.end} WIB)`];
    if (range.crossesMidnight) {
      descParts.push(`Selesai keesokan hari (${range.endDateWib} ${timeConfig.end} WIB)`);
    }
    if (day.extraRole?.trim()) {
      descParts.push(`Tugas tambahan: ${day.extraRole.trim()}`);
    }
    if (ownerName?.trim()) {
      descParts.push(`Nama: ${ownerName.trim()}`);
    }
    if (day.note?.trim()) {
      descParts.push(`Catatan: ${day.note.trim()}`);
    }

    rawLines.push("BEGIN:VEVENT");
    rawLines.push(`UID:${uid}`);
    rawLines.push(`DTSTAMP:${dtStampUtc}`);
    rawLines.push(`DTSTART:${range.dtStartUtc}`);
    rawLines.push(`DTEND:${range.dtEndUtc}`);
    rawLines.push(`SUMMARY:${escapeIcsText(summary)}`);
    rawLines.push(`DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`);
    if (unitName?.trim()) {
      rawLines.push(`LOCATION:${escapeIcsText(unitName.trim())}`);
    }
    rawLines.push("STATUS:CONFIRMED");
    rawLines.push("TRANSP:OPAQUE");
    rawLines.push("BEGIN:VALARM");
    rawLines.push("ACTION:DISPLAY");
    rawLines.push("TRIGGER:-PT60M");
    rawLines.push(`DESCRIPTION:${escapeIcsText(`Pengingat: ${summary}`)}`);
    rawLines.push("END:VALARM");
    rawLines.push("END:VEVENT");
  }

  rawLines.push("END:VCALENDAR");
  const foldedLines = rawLines.map((line) => foldIcsLine(line));
  return `${foldedLines.join("\r\n")}\r\n`;
}
