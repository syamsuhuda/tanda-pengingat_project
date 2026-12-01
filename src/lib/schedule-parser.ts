import * as XLSX from "xlsx";
import { getGeminiConfig } from "./env";
import {
  GeminiScheduleParseSchema,
  normalizeShiftCode,
  type ExtraRoleColor,
  type GeminiScheduleParseResult,
  type ScheduleDayEntry,
  type ScheduleLegendItem,
  type ScheduleProfile,
} from "./schedule-schema";
import { getDaysInYyyyMm, normalizeDaysForMonth } from "./schedule-store";
import { getTodayWibDate, getWibDayOfWeekFromYmd } from "./timezone";

export interface ScheduleDraftResult {
  month: string;
  days: ScheduleDayEntry[];
  legend: ScheduleLegendItem[];
  reportedOffTotal: number | null;
  warnings: string[];
  flaggedDays: number[];
  matchedRowFound: boolean;
  matchedRowName: string | null;
  matchedRowNip: string | null;
}

const DAY_ABBR_TO_DOW: Record<string, number> = {
  MG: 0,
  MIN: 0,
  MINGGU: 0,
  SN: 1,
  SEN: 1,
  SENIN: 1,
  SL: 2,
  SEL: 2,
  SELASA: 2,
  RB: 3,
  RAB: 3,
  RABU: 3,
  KM: 4,
  KAM: 4,
  KAMIS: 4,
  JM: 5,
  JUM: 5,
  JUMAT: 5,
  SB: 6,
  SAB: 6,
  SABTU: 6,
};

function parseDayAbbrToDow(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z]/g, "");
  return DAY_ABBR_TO_DOW[cleaned] ?? null;
}

function normalizePersonText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(ns|s\.?kep|a\.?md\.?kep|amd\.?kep|s\.?tr\.?kep|m\.?kep|dr|hj|h)\b\.?/gi, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeNipDigits(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}

function matchesTargetProfileRow(
  rowCells: string[],
  profile: ScheduleProfile,
): { matched: boolean; matchedName: string | null; matchedNip: string | null } {
  const targetNip = normalizeNipDigits(profile.nip);
  const candidateNames = [profile.fullName, ...profile.aliases]
    .map(normalizePersonText)
    .filter((n) => n.length >= 2);

  if (targetNip.length >= 6) {
    for (const cell of rowCells) {
      const cellDigits = normalizeNipDigits(cell);
      if (cellDigits.length >= 6 && (cellDigits === targetNip || cellDigits.includes(targetNip) || targetNip.includes(cellDigits))) {
        return { matched: true, matchedName: rowCells[1] || profile.fullName, matchedNip: cell };
      }
    }
  }

  for (const cell of rowCells) {
    const normCell = normalizePersonText(cell);
    if (normCell.length < 2) continue;
    for (const target of candidateNames) {
      if (normCell === target || normCell.includes(target) || target.includes(normCell)) {
        return { matched: true, matchedName: cell, matchedNip: null };
      }
    }
  }

  return { matched: false, matchedName: null, matchedNip: null };
}

export function parseExcelScheduleBuffer(
  buffer: Buffer,
  profile: ScheduleProfile,
  targetMonth?: string,
): GeminiScheduleParseResult {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error("File Excel tidak memiliki sheet yang bisa dibaca.");
  }

  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) {
    throw new Error("Sheet pertama pada file Excel tidak ditemukan.");
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  let headerRowIdx = -1;
  const dayColMap = new Map<number, number>();
  let offTotalColIdx = -1;

  for (let r = 0; r < Math.min(rows.length, 30); r += 1) {
    const row = rows[r] ?? [];
    const foundDays = new Map<number, number>();
    for (let c = 0; c < row.length; c += 1) {
      const val = String(row[c] ?? "").trim();
      if (/^\d{1,2}$/.test(val)) {
        const num = Number(val);
        if (num >= 1 && num <= 31 && !foundDays.has(num)) {
          foundDays.set(num, c);
        }
      }
    }
    if (foundDays.size >= 15) {
      headerRowIdx = r;
      for (const [dayNum, colIdx] of foundDays.entries()) {
        dayColMap.set(dayNum, colIdx);
      }
      for (let c = 0; c < row.length; c += 1) {
        const val = String(row[c] ?? "").trim().toLowerCase();
        if (val.includes("libur") || val === "total l") {
          offTotalColIdx = c;
        }
      }
      break;
    }
  }

  if (headerRowIdx === -1 || dayColMap.size === 0) {
    throw new Error(
      "Header kolom tanggal (1..31) tidak ditemukan di file Excel. Pastikan format tabel sesuai.",
    );
  }

  // Cek baris di bawah header untuk singkatan hari (MG, SN, SL, ...)
  let firstDayOfMonthHeader: string | null = null;
  const day1Col = dayColMap.get(1);
  if (day1Col !== undefined && headerRowIdx + 1 < rows.length) {
    const nextRow = rows[headerRowIdx + 1] ?? [];
    const abbr = String(nextRow[day1Col] ?? "").trim();
    if (parseDayAbbrToDow(abbr) !== null) {
      firstDayOfMonthHeader = abbr.toUpperCase();
    }
  }

  // Cari baris target berdasarkan profil
  let targetRowIdx = -1;
  let matchedRowName: string | null = null;
  let matchedRowNip: string | null = null;

  for (let r = headerRowIdx + 1; r < rows.length; r += 1) {
    const row = (rows[r] ?? []).map((cell) => String(cell ?? "").trim());
    const match = matchesTargetProfileRow(row, profile);
    if (match.matched) {
      targetRowIdx = r;
      matchedRowName = match.matchedName;
      matchedRowNip = match.matchedNip;
      break;
    }
  }

  if (targetRowIdx === -1) {
    throw new Error(
      `Baris atas nama "${profile.fullName || "(belum diatur)"}" tidak ditemukan di file Excel. Cek Nama Lengkap atau NIP pada Profil Jadwal Dinas.`,
    );
  }

  const targetRow = rows[targetRowIdx] ?? [];
  const entries: GeminiScheduleParseResult["entries"] = [];

  for (const [dayNum, colIdx] of Array.from(dayColMap.entries()).sort((a, b) => a[0] - b[0])) {
    const rawShift = String(targetRow[colIdx] ?? "").trim();
    const shift = normalizeShiftCode(rawShift);
    let headerDayAbbr: string | null = null;
    if (headerRowIdx + 1 < rows.length) {
      const abbr = String((rows[headerRowIdx + 1] ?? [])[colIdx] ?? "").trim();
      if (parseDayAbbrToDow(abbr) !== null) {
        headerDayAbbr = abbr.toUpperCase();
      }
    }

    entries.push({
      day: dayNum,
      headerDayAbbr,
      shift,
      extraRole: null,
      extraRoleColor: "none",
      confidence: shift || rawShift === "" ? "high" : "medium",
      hasHandwrittenRevision: false,
    });
  }

  let reportedOffTotal: number | null = null;
  if (offTotalColIdx !== -1) {
    const rawTotal = String(targetRow[offTotalColIdx] ?? "").trim();
    if (/^\d+$/.test(rawTotal)) {
      reportedOffTotal = Number(rawTotal);
    }
  }

  let detectedMonth: number | null = null;
  let detectedYear: number | null = null;
  if (targetMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) {
    const [y, m] = targetMonth.split("-");
    detectedYear = Number(y);
    detectedMonth = Number(m);
  }

  return {
    detectedMonth,
    detectedYear,
    matchedRowName,
    matchedRowNip,
    matchedRowFound: true,
    reportedOffTotal,
    firstDayOfMonthHeader,
    legend: [],
    entries,
  };
}

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    detectedMonth: { type: "INTEGER", nullable: true },
    detectedYear: { type: "INTEGER", nullable: true },
    matchedRowName: { type: "STRING", nullable: true },
    matchedRowNip: { type: "STRING", nullable: true },
    matchedRowFound: { type: "BOOLEAN" },
    reportedOffTotal: { type: "INTEGER", nullable: true },
    firstDayOfMonthHeader: { type: "STRING", nullable: true },
    legend: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          color: { type: "STRING" },
          label: { type: "STRING" },
        },
        required: ["color", "label"],
      },
    },
    entries: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          day: { type: "INTEGER" },
          headerDayAbbr: { type: "STRING", nullable: true },
          shift: { type: "STRING" },
          extraRole: { type: "STRING", nullable: true },
          extraRoleColor: {
            type: "STRING",
            enum: ["pink", "blue", "teal", "amber", "purple", "none"],
          },
          confidence: {
            type: "STRING",
            enum: ["high", "medium", "low"],
          },
          hasHandwrittenRevision: { type: "BOOLEAN" },
        },
        required: [
          "day",
          "headerDayAbbr",
          "shift",
          "extraRole",
          "extraRoleColor",
          "confidence",
          "hasHandwrittenRevision",
        ],
      },
    },
  },
  required: [
    "detectedMonth",
    "detectedYear",
    "matchedRowName",
    "matchedRowNip",
    "matchedRowFound",
    "reportedOffTotal",
    "firstDayOfMonthHeader",
    "legend",
    "entries",
  ],
} as const;

function buildGeminiSchedulePrompt(profile: ScheduleProfile, targetMonth?: string): string {
  const aliasesText =
    profile.aliases.length > 0 ? profile.aliases.join(", ") : "(tidak ada alias tambahan)";
  const monthHint = targetMonth ? `Petunjuk bulan yang sedang dibuka user: ${targetMonth}.` : "";

  return [
    "Kamu adalah sistem pembaca tabel Jadwal Dinas Rumah Sakit di Indonesia dengan akurasi sangat tinggi.",
    "Gambar dapat berupa foto kertas jadwal cetak (yang mungkin sedikit melengkung atau memiliki coretan pulpen revisi) ATAU foto miring layar laptop (WPS Office / Excel).",
    "",
    "STRUKTUR TABEL JADWAL RS:",
    "- Kolom kiri: NO, NAMA LENGKAP, NIP.",
    "- Kolom tengah: TANGGAL (angka 1 sampai 30 atau 31) dan baris HARI di bawahnya (MG, SN, SL, RB, KM, JM, SB).",
    "- Kolom kanan: Σ Libur (total hari libur 'L' pada baris tersebut).",
    "- Baris perawat biasanya dipisahkan oleh beberapa baris kosong antar tim.",
    "- Bagian bawah tabel kadang memiliki ringkasan JUMLAH SHIFT serta kotak KETERANGAN warna sel.",
    "",
    "IDENTITAS BARIS TARGET YANG HARUS DIKUNCI:",
    `- Nama Lengkap Target: "${profile.fullName || "(belum diisi)"}"`,
    `- Variasi/Singkatan Nama: ${aliasesText}`,
    `- NIP Target: "${profile.nip || "(tidak diisi)"}"`,
    `- Unit/Ruangan: "${profile.unitName || "(opsional)"}"`,
    monthHint,
    "",
    "ATURAN KETAT PEMBACAAN:",
    "1. PENGUNCIAN BARIS: Kunci baris target HANYA berdasarkan pencocokan NAMA LENGKAP / variasi nama dan/atau NIP di atas. JANGAN pernah mengasumsikan nomor urut baris tetap. Jika baris target tidak ditemukan, set matchedRowFound: false.",
    "2. KETELITIAN KOLOM & CORETAN: Telusuri garis kolom vertikal secara hati-hati satu per satu dari tanggal 1 sampai tanggal terakhir (atau seluruh rentang tanggal yang tampak jika foto close-up sebagian) agar tidak bergeser 1 kolom pun. Jika ada huruf/kode yang dicoret pulpen lalu ditulis revisi di samping/atasnya, baca nilai revisi terbaru dan set hasHandwrittenRevision: true serta confidence: 'low'.",
    "3. KODE SHIFT VALID: P, S, M, L, C, T, MN, atau '' jika kosong.",
    "4. WARNA LATAR SEL (KRITIS): Abaikan warna latar kolom NIP. Fokus hanya pada warna latar sel di dalam kolom tanggal 1-31. Jika sel tanggal memiliki warna latar khusus (misal pink/magenta = 'PJ Shift', biru/cyan/toska = 'Tim Code Blue' atau 'Oncall', sesuai kotak KETERANGAN di foto), isi extraRole dengan nama tugasnya dan extraRoleColor sesuai warnanya. Jika sel berwarna putih/polos biasa, isi extraRole: null dan extraRoleColor: 'none'.",
    "5. HEADER & TOTAL LIBUR: Catat singkatan hari pada tanggal 1 di firstDayOfMonthHeader (jika tanggal 1 tampak), headerDayAbbr per tanggal bila terbaca, serta angka kolom Σ Libur pada reportedOffTotal.",
  ]
    .filter(Boolean)
    .join("\n");
}

export class GeminiParseError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: string;

  constructor(message: string, errorCode: string, statusCode: number) {
    super(message);
    this.name = "GeminiParseError";
    this.errorCode = errorCode;
    this.statusCode = statusCode;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGeminiWithDeadline(params: {
  apiKey: string;
  candidateModels: string[];
  mimeType: string;
  base64Data: string;
  prompt: string;
  deadlineMs: number;
}): Promise<GeminiScheduleParseResult> {
  const { apiKey, candidateModels, mimeType, base64Data, prompt, deadlineMs } = params;

  let sawRateLimit = false;
  let sawBusyOrTimeout = false;

  modelLoop: for (let index = 0; index < candidateModels.length; index += 1) {
    const rawModel = candidateModels[index] ?? "";
    const cleanModel = rawModel.trim().replace(/^models\//i, "");
    if (!cleanModel) continue;

    const isPrimary = index === 0;
    const maxAttempts = isPrimary ? 2 : 1;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 4_000) {
        console.warn("[Gemini Vision] Sisa waktu kurang dari 4000ms, menghentikan fallback loop.");
        sawBusyOrTimeout = true;
        break modelLoop;
      }

      const timeoutMs = Math.min(18_000, remainingMs);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: mimeType,
                      data: base64Data,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 8192,
              responseMimeType: "application/json",
              responseSchema: GEMINI_RESPONSE_SCHEMA,
            },
          }),
        });
      } catch (err) {
        clearTimeout(timeoutHandle);
        const isTimeout = err instanceof Error && err.name === "AbortError";
        console.warn(
          `[Gemini Vision] Model ${cleanModel} percobaan ${attempt} gagal (${isTimeout ? "timeout" : "network_error"}).`,
        );
        sawBusyOrTimeout = true;
        if (isPrimary && attempt < maxAttempts && deadlineMs - Date.now() > 5_500) {
          await sleep(1_500);
          continue;
        }
        break;
      } finally {
        clearTimeout(timeoutHandle);
      }

      if (!response.ok) {
        const status = response.status;
        if (status === 400 || status === 401 || status === 403) {
          const errDetail = await response.text().catch(() => "");
          console.error(
            `[Gemini Vision] Error fatal pada model ${cleanModel} (HTTP ${status}):`,
            errDetail.slice(0, 300),
          );
          throw new GeminiParseError(
            "Layanan pembaca jadwal belum dapat memproses permintaan ini. Silakan hubungi admin.",
            "GEMINI_FATAL_ERROR",
            status === 400 ? 400 : 500,
          );
        }

        console.warn(
          `[Gemini Vision] Model ${cleanModel} percobaan ${attempt} gagal dengan HTTP ${status}.`,
        );

        if (status === 429) {
          sawRateLimit = true;
          // Jika 429 atau 404, langsung pindah ke fallback tanpa retry.
          break;
        }

        if (status === 404) {
          sawBusyOrTimeout = true;
          break;
        }

        if (status === 503 || status === 500 || status === 502 || status === 504) {
          sawBusyOrTimeout = true;
          if (isPrimary && attempt < maxAttempts && deadlineMs - Date.now() > 5_500) {
            await sleep(1_500);
            continue;
          }
          break;
        }

        sawBusyOrTimeout = true;
        break;
      }

      const json = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        throw new GeminiParseError(
          "Hasil pembacaan foto kosong. Coba ambil foto ulang yang lebih terang dan fokus.",
          "EMPTY_GEMINI_RESPONSE",
          400,
        );
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        throw new GeminiParseError(
          "Format hasil pembacaan foto tidak sesuai. Silakan coba foto ulang.",
          "INVALID_GEMINI_JSON",
          400,
        );
      }

      const validated = GeminiScheduleParseSchema.safeParse(parsedJson);
      if (!validated.success) {
        throw new GeminiParseError(
          "Data jadwal dari foto belum lengkap. Coba foto lebih dekat agar tabel terbaca jelas.",
          "INCOMPLETE_GEMINI_DATA",
          400,
        );
      }

      console.info(
        `[Gemini Vision] Berhasil memakai model ${cleanModel} (percobaan ${attempt}, HTTP ${response.status}).`,
      );
      return validated.data;
    }
  }

  if (sawRateLimit && !sawBusyOrTimeout) {
    throw new GeminiParseError(
      "Permintaan sedang terlalu banyak. Tunggu sebentar lalu coba lagi ya.",
      "RATE_LIMITED",
      429,
    );
  }

  throw new GeminiParseError(
    "Layanan pembaca jadwal sedang sibuk. Tunggu 15-30 detik lalu coba lagi ya.",
    "SERVICE_BUSY",
    503,
  );
}

export async function parseScheduleImagesWithGemini(params: {
  images: Array<{ mimeType: string; base64Data: string }>;
  profile: ScheduleProfile;
  targetMonth?: string;
}): Promise<GeminiScheduleParseResult[]> {
  const { apiKey, candidateModels } = getGeminiConfig();
  if (!apiKey) {
    throw new GeminiParseError(
      "Fitur baca foto otomatis belum aktif, silakan isi jadwal manual atau hubungi admin.",
      "GEMINI_NOT_CONFIGURED",
      400,
    );
  }

  const deadlineMs = Date.now() + 52_000;
  const prompt = buildGeminiSchedulePrompt(params.profile, params.targetMonth);

  return Promise.all(
    params.images.map((img) =>
      callGeminiWithDeadline({
        apiKey,
        candidateModels,
        mimeType: img.mimeType,
        base64Data: img.base64Data,
        prompt,
        deadlineMs,
      }),
    ),
  );
}

const CONFIDENCE_RANK: Record<"high" | "medium" | "low", number> = {
  high: 3,
  medium: 2,
  low: 1,
};

export function crossValidateAndBuildDraft(params: {
  parsedResults: GeminiScheduleParseResult[];
  profile: ScheduleProfile;
  targetMonth?: string;
}): ScheduleDraftResult {
  const { parsedResults, targetMonth } = params;
  const warnings: string[] = [];

  let detectedYear: number | null = null;
  let detectedMonth: number | null = null;
  let matchedRowFound = false;
  let matchedRowName: string | null = null;
  let matchedRowNip: string | null = null;
  let reportedOffTotal: number | null = null;
  let firstDayOfMonthHeader: string | null = null;
  const legendMap = new Map<string, ScheduleLegendItem>();

  const mergedEntries = new Map<number, GeminiScheduleParseResult["entries"][number]>();

  for (const res of parsedResults) {
    if (res.matchedRowFound) {
      matchedRowFound = true;
      matchedRowName = matchedRowName ?? res.matchedRowName;
      matchedRowNip = matchedRowNip ?? res.matchedRowNip;
    }
    if (res.detectedYear && res.detectedMonth) {
      detectedYear = detectedYear ?? res.detectedYear;
      detectedMonth = detectedMonth ?? res.detectedMonth;
    }
    if (res.reportedOffTotal !== null) {
      reportedOffTotal = res.reportedOffTotal;
    }
    if (res.firstDayOfMonthHeader) {
      firstDayOfMonthHeader = firstDayOfMonthHeader ?? res.firstDayOfMonthHeader;
    }
    for (const item of res.legend) {
      const key = `${item.color.toLowerCase()}::${item.label.toLowerCase()}`;
      if (!legendMap.has(key) && item.label.trim()) {
        legendMap.set(key, item);
      }
    }

    for (const entry of res.entries) {
      const prev = mergedEntries.get(entry.day);
      if (!prev) {
        mergedEntries.set(entry.day, entry);
      } else {
        const prevScore =
          (normalizeShiftCode(prev.shift) ? 10 : 0) + CONFIDENCE_RANK[prev.confidence];
        const nextScore =
          (normalizeShiftCode(entry.shift) ? 10 : 0) + CONFIDENCE_RANK[entry.confidence];
        if (nextScore > prevScore) {
          mergedEntries.set(entry.day, entry);
        }
      }
    }
  }

  let resolvedMonth = getTodayWibDate().slice(0, 7);
  if (targetMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonth)) {
    resolvedMonth = targetMonth;
  }
  if (
    detectedYear &&
    detectedMonth &&
    detectedYear >= 2020 &&
    detectedYear <= 2040 &&
    detectedMonth >= 1 &&
    detectedMonth <= 12
  ) {
    resolvedMonth = `${detectedYear}-${String(detectedMonth).padStart(2, "0")}`;
  }

  const daysInMonth = getDaysInYyyyMm(resolvedMonth);
  const rawDays: ScheduleDayEntry[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const entry = mergedEntries.get(day);
    const dayStr = String(day).padStart(2, "0");
    const dateWib = `${resolvedMonth}-${dayStr}`;

    if (entry) {
      const normalizedShift = normalizeShiftCode(entry.shift);
      const extraRoleColor: ExtraRoleColor =
        entry.extraRole && entry.extraRole.trim().length > 0 ? entry.extraRoleColor : "none";
      rawDays.push({
        day,
        dateWib,
        shift: normalizedShift,
        extraRole: entry.extraRole?.trim() || null,
        extraRoleColor,
        confidence:
          entry.hasHandwrittenRevision || (entry.shift.trim() !== "" && normalizedShift === "")
            ? "low"
            : entry.confidence,
        hasHandwrittenRevision: entry.hasHandwrittenRevision,
        note: null,
      });
    } else {
      rawDays.push({
        day,
        dateWib,
        shift: "",
        extraRole: null,
        extraRoleColor: "none",
        confidence: "low",
        hasHandwrittenRevision: false,
        note: null,
      });
    }
  }

  const days = normalizeDaysForMonth(resolvedMonth, rawDays);

  if (!matchedRowFound) {
    const targetDesc = [
      params.profile.fullName ? `nama "${params.profile.fullName}"` : null,
      params.profile.nip ? `NIP ${params.profile.nip}` : null,
    ]
      .filter(Boolean)
      .join(" / ");
    warnings.push(
      `Baris ${targetDesc || "pemilik jadwal"} belum terbaca di foto. Pastikan nama atau NIP terlihat jelas dan sesuai dengan profil jadwal.`,
    );
  }

  // Validasi Hari Tanggal 1 + sampel headerDayAbbr
  const actualDay1Dow = getWibDayOfWeekFromYmd(`${resolvedMonth}-01`);
  const parsedDay1Dow = parseDayAbbrToDow(
    firstDayOfMonthHeader ?? mergedEntries.get(1)?.headerDayAbbr,
  );
  let headerMismatch = parsedDay1Dow !== null && parsedDay1Dow !== actualDay1Dow;

  if (!headerMismatch) {
    for (const sampleDay of [1, 5, 10, 15, 20, 25]) {
      const sample = mergedEntries.get(sampleDay);
      if (sample && sampleDay <= daysInMonth) {
        const expectedDow = getWibDayOfWeekFromYmd(
          `${resolvedMonth}-${String(sampleDay).padStart(2, "0")}`,
        );
        const parsedSampleDow = parseDayAbbrToDow(sample.headerDayAbbr);
        if (parsedSampleDow !== null && parsedSampleDow !== expectedDow) {
          headerMismatch = true;
          break;
        }
      }
    }
  }

  if (headerMismatch) {
    warnings.push(
      "Hari pada header foto tampak berbeda dari kalender bulan ini — periksa apakah kolom bergeser atau bulan salah pilih.",
    );
  }

  // Validasi Σ Libur
  const actualOffTotal = days.filter((d) => d.shift === "L").length;
  if (reportedOffTotal !== null && actualOffTotal !== reportedOffTotal) {
    warnings.push(
      `Total Libur (L) terbaca ${actualOffTotal} hari, sedangkan kolom Σ Libur di kertas tertulis ${reportedOffTotal} hari. Cek kembali kotak yang ditandai kuning.`,
    );
  }

  const flaggedDays = days
    .filter((d) => d.confidence === "low" || d.hasHandwrittenRevision || d.shift === "")
    .map((d) => d.day);

  return {
    month: resolvedMonth,
    days,
    legend: Array.from(legendMap.values()),
    reportedOffTotal,
    warnings,
    flaggedDays,
    matchedRowFound,
    matchedRowName,
    matchedRowNip,
  };
}
