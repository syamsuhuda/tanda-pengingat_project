import { z } from "zod";
import { DEFAULT_UNIFORM_DAY_COLORS } from "./schedule-colors";

export const SHIFT_CODES = ["P", "S", "M", "L", "C", "T", "MN", ""] as const;
export type ShiftCode = (typeof SHIFT_CODES)[number];

export const EXTRA_ROLE_COLORS = ["pink", "blue", "teal", "amber", "purple", "none"] as const;
export type ExtraRoleColor = (typeof EXTRA_ROLE_COLORS)[number];

export const SHIFT_CONFIDENCE_LEVELS = ["high", "medium", "low"] as const;
export type ShiftConfidence = (typeof SHIFT_CONFIDENCE_LEVELS)[number];

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const YYYY_MM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const YYYY_MM_DD_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const ShiftTimeConfigSchema = z.object({
  start: z.string().trim().regex(HH_MM_REGEX, "Format jam mulai harus HH:MM (contoh 07:00)."),
  end: z.string().trim().regex(HH_MM_REGEX, "Format jam selesai harus HH:MM (contoh 14:00)."),
  label: z.string().trim().min(1, "Label shift wajib diisi.").max(40),
});

export type ShiftTimeConfig = z.infer<typeof ShiftTimeConfigSchema>;

export const ShiftTimesMapSchema = z.object({
  P: ShiftTimeConfigSchema,
  S: ShiftTimeConfigSchema,
  M: ShiftTimeConfigSchema,
  T: ShiftTimeConfigSchema,
  MN: ShiftTimeConfigSchema,
});

export type ShiftTimesMap = z.infer<typeof ShiftTimesMapSchema>;

export const DEFAULT_SHIFT_TIMES: ShiftTimesMap = {
  P: { start: "07:00", end: "14:00", label: "Pagi" },
  S: { start: "14:00", end: "21:00", label: "Siang" },
  M: { start: "21:00", end: "07:00", label: "Malam" },
  T: { start: "10:00", end: "17:00", label: "Tanggung" },
  MN: { start: "21:00", end: "07:00", label: "Malam Khusus" },
};

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export const UniformDayColorsSchema = z.object({
  "0": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["0"]),
  "1": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["1"]),
  "2": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["2"]),
  "3": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["3"]),
  "4": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["4"]),
  "5": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["5"]),
  "6": z.string().trim().regex(HEX_COLOR_REGEX).default(DEFAULT_UNIFORM_DAY_COLORS["6"]),
});

const RowNumberInputSchema = z.preprocess((val) => {
  if (val === "" || val === undefined || val === null) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    return Number.isNaN(num) ? val : num;
  }
  return val;
}, z.number().int("No. Urut di tabel harus berupa angka bulat.").min(1, "No. Urut di tabel minimal 1.").max(99, "No. Urut di tabel maksimal 99.").nullable());

export const ScheduleProfileSchema = z.object({
  fullName: z.string().trim().max(120).default(""),
  aliases: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  rowNumber: RowNumberInputSchema.optional().default(null),
  nip: z.string().trim().max(60).default(""),
  unitName: z.string().trim().max(120).default(""),
  tokenVersion: z.number().int().min(1).default(1),
  shiftTimes: ShiftTimesMapSchema.default(DEFAULT_SHIFT_TIMES),
  uniformDayColors: UniformDayColorsSchema.optional().default(DEFAULT_UNIFORM_DAY_COLORS),
});

export type ScheduleProfile = z.infer<typeof ScheduleProfileSchema>;

export const ScheduleProfileUpdateSchema = z.object({
  fullName: z.string().trim().min(1, "Nama lengkap sesuai jadwal wajib diisi.").max(120),
  aliases: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
  rowNumber: RowNumberInputSchema.optional().default(null),
  nip: z.string().trim().max(60).default(""),
  unitName: z.string().trim().max(120).default(""),
  shiftTimes: ShiftTimesMapSchema,
  uniformDayColors: UniformDayColorsSchema.optional(),
  rotateToken: z.boolean().optional().default(false),
});

export type ScheduleProfileUpdateInput = z.infer<typeof ScheduleProfileUpdateSchema>;

export const ScheduleDayEntrySchema = z.object({
  day: z.number().int().min(1).max(31),
  dateWib: z.string().trim().regex(YYYY_MM_DD_REGEX, "Format tanggal harus YYYY-MM-DD."),
  shift: z.enum(SHIFT_CODES),
  extraRole: z.string().trim().max(60).nullable().default(null),
  extraRoleColor: z.enum(EXTRA_ROLE_COLORS).default("none"),
  customColor: z.string().trim().regex(HEX_COLOR_REGEX).nullable().optional().default(null),
  confidence: z.enum(SHIFT_CONFIDENCE_LEVELS).default("high"),
  hasHandwrittenRevision: z.boolean().default(false),
  note: z.string().trim().max(200).nullable().default(null),
});

export type ScheduleDayEntry = z.infer<typeof ScheduleDayEntrySchema>;

export const ScheduleLegendItemSchema = z.object({
  color: z.string().trim().max(40),
  label: z.string().trim().max(80),
});

export type ScheduleLegendItem = z.infer<typeof ScheduleLegendItemSchema>;

export const ScheduleExportPreferencesSchema = z.object({
  colorMode: z.enum(["original", "highlight_off"]).default("original"),
  showExtraRole: z.boolean().default(true),
  format: z.enum(["landscape", "wallpaper"]).default("landscape"),
});

export type ScheduleExportPreferences = z.infer<typeof ScheduleExportPreferencesSchema>;

export const ScheduleMonthRecordSchema = z.object({
  month: z.string().trim().regex(YYYY_MM_REGEX, "Format bulan harus YYYY-MM."),
  days: z.array(ScheduleDayEntrySchema).min(28).max(31),
  legend: z.array(ScheduleLegendItemSchema).default([]),
  reportedOffTotal: z.number().int().min(0).max(31).nullable().default(null),
  warnings: z.array(z.string()).default([]),
  // Field lama di Redis diabaikan secara aman untuk backward compatibility.
  syncedOffDates: z.array(z.string()).optional(),
  syncEnabled: z.boolean().optional(),
  uniformDayColors: UniformDayColorsSchema.optional(),
  exportPreferences: ScheduleExportPreferencesSchema.default({
    colorMode: "original",
    showExtraRole: true,
    format: "landscape",
  }),
  updatedAt: z.string().default(""),
  updatedBy: z.enum(["admin", "partner", "laras-app"]).default("admin"),
});

export type ScheduleMonthRecord = z.infer<typeof ScheduleMonthRecordSchema>;

export const SaveScheduleRequestSchema = z.object({
  month: z.string().trim().regex(YYYY_MM_REGEX, "Format bulan harus YYYY-MM."),
  days: z.array(ScheduleDayEntrySchema).min(28).max(31),
  legend: z.array(ScheduleLegendItemSchema).optional().default([]),
  reportedOffTotal: z.number().int().min(0).max(31).nullable().optional().default(null),
  warnings: z.array(z.string().max(300)).optional().default([]),
  // Opsional agar klien lama tetap valid, namun tidak lagi diproses.
  syncHolidays: z.boolean().optional(),
  uniformDayColors: UniformDayColorsSchema.optional(),
  exportPreferences: ScheduleExportPreferencesSchema.optional(),
  expectedUpdatedAt: z.string().optional(),
  forceOverwrite: z.boolean().optional().default(false),
});

export type SaveScheduleRequest = z.infer<typeof SaveScheduleRequestSchema>;

export const IMAGE_ORIENTATIONS = [
  "upright",
  "rotated_90_cw",
  "rotated_90_ccw",
  "rotated_180",
] as const;
export type ImageOrientation = (typeof IMAGE_ORIENTATIONS)[number];

export const GeminiScheduleParseSchema = z.object({
  imageOrientation: z.enum(IMAGE_ORIENTATIONS).optional().default("upright"),
  detectedMonth: z.number().int().min(1).max(12).nullable(),
  detectedYear: z.number().int().min(2020).max(2040).nullable(),
  detectedRoster: z
    .array(
      z.object({
        rowNumber: z.string(),
        name: z.string(),
        nip: z.string().nullable(),
      }),
    )
    .optional()
    .default([]),
  matchedRowNumber: z.string().nullable().optional().default(null),
  matchedRowName: z.string().nullable(),
  matchedRowNip: z.string().nullable(),
  matchedRowFound: z.boolean(),
  neighborRowAboveName: z.string().nullable().optional().default(null),
  neighborRowBelowName: z.string().nullable().optional().default(null),
  reportedOffTotal: z.number().int().min(0).max(31).nullable(),
  firstDayOfMonthHeader: z.string().nullable(),
  rawShiftSequence: z.string().optional().default(""),
  legend: z.array(
    z.object({
      color: z.string(),
      label: z.string(),
    }),
  ),
  entries: z.array(
    z.object({
      day: z.number().int().min(1).max(31),
      headerDayAbbr: z.string().nullable(),
      shift: z.string(),
      extraRole: z.string().nullable(),
      extraRoleColor: z.enum(EXTRA_ROLE_COLORS),
      confidence: z.enum(SHIFT_CONFIDENCE_LEVELS),
      hasHandwrittenRevision: z.boolean(),
    }),
  ),
});

export type GeminiScheduleParseResult = z.infer<typeof GeminiScheduleParseSchema>;

export interface ShiftCountsSummary {
  P: number;
  S: number;
  M: number;
  L: number;
  C: number;
  T: number;
  MN: number;
  empty: number;
}

export function normalizeShiftCode(raw: string | null | undefined): ShiftCode {
  const cleaned = (raw ?? "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (cleaned === "P" || cleaned === "PAGI") return "P";
  if (cleaned === "S" || cleaned === "SIANG") return "S";
  if (cleaned === "M" || cleaned === "MALAM") return "M";
  if (cleaned === "L" || cleaned === "LIBUR" || cleaned === "OFF") return "L";
  if (cleaned === "C" || cleaned === "CUTI") return "C";
  if (cleaned === "T" || cleaned === "TANGGUNG") return "T";
  if (cleaned === "MN") return "MN";
  return "";
}

export function computeShiftCounts(days: ScheduleDayEntry[]): ShiftCountsSummary {
  const counts: ShiftCountsSummary = {
    P: 0,
    S: 0,
    M: 0,
    L: 0,
    C: 0,
    T: 0,
    MN: 0,
    empty: 0,
  };
  for (const item of days) {
    if (item.shift === "") {
      counts.empty += 1;
    } else {
      counts[item.shift] += 1;
    }
  }
  return counts;
}
