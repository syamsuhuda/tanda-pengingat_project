export type UniformDayKey = "0" | "1" | "2" | "3" | "4" | "5" | "6";

export type UniformDayColors = Record<UniformDayKey, string>;

export const DEFAULT_UNIFORM_DAY_COLORS: UniformDayColors = {
  "0": "#0D4B94", // Minggu - Biru Royal
  "1": "#0D4B94", // Senin  - Biru Royal
  "2": "#0D4B94", // Selasa - Biru Royal
  "3": "#7A0448", // Rabu   - Maroon
  "4": "#0D4B94", // Kamis  - Biru Royal
  "5": "#0D4B94", // Jumat  - Biru Royal
  "6": "#7A0448", // Sabtu  - Maroon
};

export const UNIFORM_DAY_LABELS: Array<{ key: UniformDayKey; short: string; full: string }> = [
  { key: "0", short: "Min", full: "Minggu" },
  { key: "1", short: "Sen", full: "Senin" },
  { key: "2", short: "Sel", full: "Selasa" },
  { key: "3", short: "Rab", full: "Rabu" },
  { key: "4", short: "Kam", full: "Kamis" },
  { key: "5", short: "Jum", full: "Jumat" },
  { key: "6", short: "Sab", full: "Sabtu" },
];

export interface HospitalUniformPreset {
  name: string;
  hex: string;
}

export const HOSPITAL_UNIFORM_PRESETS: HospitalUniformPreset[] = [
  { name: "Biru Royal", hex: "#0D4B94" },
  { name: "Maroon", hex: "#7A0448" },
  { name: "Navy Gelap", hex: "#1E3A5F" },
  { name: "Hijau Toska / Scrub", hex: "#0F766E" },
  { name: "Hijau Botol", hex: "#166534" },
  { name: "Batik / Coklat Hangat", hex: "#854D0E" },
  { name: "Ungu / Lavender Gelap", hex: "#5B21B6" },
  { name: "Pink / Dusty Rose", hex: "#BE185D" },
  { name: "Abu-Abu", hex: "#475569" },
  { name: "Putih / Seragam Putih", hex: "#F1F5F9" },
  { name: "Krem / Khaki", hex: "#E7D8B9" },
  { name: "Hitam / Charcoal", hex: "#1E293B" },
];

export function normalizeHexColor(raw: string | null | undefined, fallback = "#0D4B94"): string {
  const trimmed = (raw ?? "").trim();
  if (/^#[0-9A-Fa-f]{6}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  return fallback;
}

export function getCellContrastStyles(hexColor: string): {
  isLight: boolean;
  textColor: string;
  subTextColor: string;
  borderColor: string;
} {
  const safeHex = normalizeHexColor(hexColor, "#0D4B94").slice(1);
  const r = Number.parseInt(safeHex.slice(0, 2), 16);
  const g = Number.parseInt(safeHex.slice(2, 4), 16);
  const b = Number.parseInt(safeHex.slice(4, 6), 16);

  // YIQ relative luminance
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  const isLight = yiq >= 150;

  if (isLight) {
    return {
      isLight: true,
      textColor: "#0F172A",
      subTextColor: "rgba(15, 23, 42, 0.86)",
      borderColor: "rgba(15, 23, 42, 0.25)",
    };
  }

  return {
    isLight: false,
    textColor: "#FFFFFF",
    subTextColor: "rgba(255, 255, 255, 0.94)",
    borderColor: "rgba(255, 255, 255, 0.35)",
  };
}

export function areUniformDayColorsDefault(colors: UniformDayColors): boolean {
  return (Object.keys(DEFAULT_UNIFORM_DAY_COLORS) as UniformDayKey[]).every(
    (k) => normalizeHexColor(colors[k]) === normalizeHexColor(DEFAULT_UNIFORM_DAY_COLORS[k]),
  );
}

export const INDONESIAN_MONTHS_TITLE_CASE = [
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

export function formatPrincessScheduleTitle(monthYyyyMm: string): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const monthName = INDONESIAN_MONTHS_TITLE_CASE[month - 1];
  if (!monthName || !Number.isInteger(year)) {
    return "Jadwal Princess";
  }
  return `Jadwal Princess Bulan ${monthName} ${year}`;
}

export function formatPrincessScheduleFilename(
  monthYyyyMm: string | undefined,
  ext: string,
): string {
  const cleanExt = ext.replace(/^\./, "") || "png";
  if (!monthYyyyMm) {
    return `jadwal-princess-bulan-aktif.${cleanExt}`;
  }
  const [yStr, mStr] = monthYyyyMm.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const monthName = INDONESIAN_MONTHS_TITLE_CASE[month - 1];
  if (!monthName || !Number.isInteger(year)) {
    return `jadwal-princess-bulan-aktif.${cleanExt}`;
  }
  return `jadwal-princess-bulan-${monthName.toLowerCase()}-${year}.${cleanExt}`;
}
