import * as XLSX from "xlsx";
import { z } from "zod";
import { getGeminiConfig } from "./env";
import {
  extractRowNumberDigits,
  findBestRosterMatch,
  getCoreNameVariations,
  scoreNameMatch,
} from "./schedule-matcher";
import {
  EXTRA_ROLE_COLORS,
  normalizeShiftCode,
  type ExtraRoleColor,
  type GeminiScheduleParseResult,
  type ImageOrientation,
  type ScheduleDayEntry,
  type ScheduleLegendItem,
  type ScheduleProfile,
} from "./schedule-schema";
import { getDaysInYyyyMm, normalizeDaysForMonth } from "./schedule-store";
import { getTodayWibDate, getWibDayOfWeekFromYmd } from "./timezone";

export const PARSER_SCHEMA_VERSION = "v2-compact-neon";

export interface GeminiUsageStats {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  apiCalls: number;
  modelsUsed: string[];
}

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
  let noColIdx = -1;
  let nameColIdx = -1;
  let nipColIdx = -1;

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
        if (val === "no" || val === "no.") noColIdx = c;
        else if (val.includes("nama")) nameColIdx = c;
        else if (val.includes("nip")) nipColIdx = c;
        else if (val.includes("libur") || val === "total l") {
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

  let firstDayOfMonthHeader: string | null = null;
  const day1Col = dayColMap.get(1);
  if (day1Col !== undefined && headerRowIdx + 1 < rows.length) {
    const nextRow = rows[headerRowIdx + 1] ?? [];
    const abbr = String(nextRow[day1Col] ?? "").trim();
    if (parseDayAbbrToDow(abbr) !== null) {
      firstDayOfMonthHeader = abbr.toUpperCase();
    }
  }

  const firstDayCol = Math.min(...Array.from(dayColMap.values()));

  interface ExcelRowCandidate {
    rowIdx: number;
    rowNumber: string | null;
    name: string;
    nip: string | null;
    score: number;
  }

  const candidates: ExcelRowCandidate[] = [];
  for (let r = headerRowIdx + 1; r < rows.length; r += 1) {
    const rawRow = rows[r] ?? [];
    const leftCells = rawRow.slice(0, firstDayCol).map((cell) => String(cell ?? "").trim());
    const rowNoStr =
      noColIdx !== -1 && noColIdx < leftCells.length
        ? leftCells[noColIdx] || null
        : leftCells.find((c) => /^\d{1,2}\.?$/.test(c)) ?? null;
    const rowNipStr =
      nipColIdx !== -1 && nipColIdx < leftCells.length ? leftCells[nipColIdx] || null : null;

    let candidateName =
      nameColIdx !== -1 && nameColIdx < leftCells.length ? leftCells[nameColIdx] || "" : "";

    if (!candidateName) {
      // Pilih sel teks terpanjang yang bukan angka murni
      candidateName =
        leftCells.find((c) => c.length >= 3 && !/^\d+$/.test(c.replace(/[\s.-]/g, ""))) ?? "";
    }

    const match = scoreNameMatch(candidateName, profile, rowNipStr);
    if (match.matched) {
      candidates.push({
        rowIdx: r,
        rowNumber: rowNoStr,
        name: candidateName,
        nip: rowNipStr,
        score: match.score,
      });
    }
  }

  let chosen: ExcelRowCandidate | null = null;
  if (profile.rowNumber !== null && profile.rowNumber !== undefined) {
    chosen =
      candidates.find((c) => extractRowNumberDigits(c.rowNumber) === profile.rowNumber) ?? null;
  }
  if (!chosen && candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    chosen = candidates[0] ?? null;
  }

  if (!chosen) {
    throw new Error(
      `Nama '${profile.fullName || "(belum diatur)"}'${profile.rowNumber ? ` (No. Urut ${profile.rowNumber})` : ""} tidak ditemukan di file Excel. Pastikan ejaan Nama Lengkap atau Variasi Nama di Profil sudah sesuai.`,
    );
  }

  const targetRow = rows[chosen.rowIdx] ?? [];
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
    imageOrientation: "upright",
    detectedMonth,
    detectedYear,
    detectedRoster: [],
    matchedRowNumber: chosen.rowNumber,
    matchedRowName: chosen.name,
    matchedRowNip: chosen.nip,
    matchedRowFound: true,
    neighborRowAboveName: null,
    neighborRowBelowName: null,
    reportedOffTotal,
    firstDayOfMonthHeader,
    rawShiftSequence: entries.map((e) => e.shift || "-").join(","),
    legend: [],
    entries,
  };
}

const COMPACT_ORIENTATION_MAP: Record<"u" | "cw" | "ccw" | "180", ImageOrientation> = {
  u: "upright",
  cw: "rotated_90_cw",
  ccw: "rotated_90_ccw",
  "180": "rotated_180",
};

const COMPACT_GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    o: {
      type: "STRING",
      enum: ["u", "cw", "ccw", "180"],
    },
    y: { type: "INTEGER", nullable: true },
    m: { type: "INTEGER", nullable: true },
    f: { type: "BOOLEAN" },
    r: { type: "STRING", nullable: true },
    n: { type: "STRING", nullable: true },
    p: { type: "STRING", nullable: true },
    a: { type: "STRING", nullable: true },
    b: { type: "STRING", nullable: true },
    l: { type: "INTEGER", nullable: true },
    h: { type: "STRING", nullable: true },
    s: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          d: { type: "INTEGER" },
          v: { type: "STRING" },
        },
        required: ["d", "v"],
      },
    },
    x: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          d: { type: "INTEGER" },
          t: { type: "STRING" },
          c: {
            type: "STRING",
            enum: ["pink", "blue", "teal", "amber", "purple", "none"],
          },
        },
        required: ["d", "t", "c"],
      },
    },
    u: {
      type: "ARRAY",
      items: { type: "INTEGER" },
    },
    w: {
      type: "ARRAY",
      items: { type: "INTEGER" },
    },
    g: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          c: { type: "STRING" },
          l: { type: "STRING" },
        },
        required: ["c", "l"],
      },
    },
    c: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          r: { type: "STRING" },
          n: { type: "STRING" },
        },
        required: ["r", "n"],
      },
    },
  },
  required: ["o", "y", "m", "f", "r", "n", "p", "a", "b", "l", "h", "s", "x", "u", "w", "g", "c"],
} as const;

const CompactGeminiResponseSchema = z.object({
  o: z.enum(["u", "cw", "ccw", "180"]).optional().default("u"),
  y: z.number().int().min(2020).max(2040).nullable(),
  m: z.number().int().min(1).max(12).nullable(),
  f: z.boolean(),
  r: z.string().nullable().optional().default(null),
  n: z.string().nullable(),
  p: z.string().nullable().optional().default(null),
  a: z.string().nullable().optional().default(null),
  b: z.string().nullable().optional().default(null),
  l: z.number().int().min(0).max(31).nullable(),
  h: z.string().nullable().optional().default(null),
  s: z
    .array(
      z.object({
        d: z.number().int().min(1).max(31),
        v: z.string(),
      }),
    )
    .default([]),
  x: z
    .array(
      z.object({
        d: z.number().int().min(1).max(31),
        t: z.string(),
        c: z.enum(EXTRA_ROLE_COLORS).optional().default("none"),
      }),
    )
    .optional()
    .default([]),
  u: z.array(z.number().int().min(1).max(31)).optional().default([]),
  w: z.array(z.number().int().min(1).max(31)).optional().default([]),
  g: z
    .array(
      z.object({
        c: z.string(),
        l: z.string(),
      }),
    )
    .optional()
    .default([]),
  c: z
    .array(
      z.object({
        r: z.string(),
        n: z.string(),
      }),
    )
    .optional()
    .default([]),
});

type CompactGeminiResponse = z.infer<typeof CompactGeminiResponseSchema>;

function expandCompactGeminiResult(compact: CompactGeminiResponse): GeminiScheduleParseResult {
  const extraMap = new Map<number, { text: string; color: ExtraRoleColor }>();
  for (const item of compact.x) {
    const trimmed = item.t.trim();
    if (trimmed) {
      extraMap.set(item.d, { text: trimmed, color: item.c });
    }
  }

  const uncertainSet = new Set<number>(compact.u);
  const handwrittenSet = new Set<number>(compact.w);
  const dedupedShifts = new Map<number, string>();
  for (const item of compact.s) {
    dedupedShifts.set(item.d, item.v);
  }

  const sortedDays = Array.from(dedupedShifts.keys()).sort((a, b) => a - b);
  const entries: GeminiScheduleParseResult["entries"] = sortedDays.map((day) => {
    const rawShift = dedupedShifts.get(day) ?? "";
    const extra = extraMap.get(day);
    const hasHandwrittenRevision = handwrittenSet.has(day);
    const isUncertain = uncertainSet.has(day);

    return {
      day,
      headerDayAbbr: day === 1 ? compact.h : null,
      shift: rawShift,
      extraRole: extra?.text ?? null,
      extraRoleColor: extra ? extra.color : "none",
      confidence: isUncertain || hasHandwrittenRevision ? "low" : "high",
      hasHandwrittenRevision,
    };
  });

  const rawShiftSequence = entries
    .map((e) => normalizeShiftCode(e.shift) || "-")
    .join(",");

  return {
    imageOrientation: COMPACT_ORIENTATION_MAP[compact.o] ?? "upright",
    detectedMonth: compact.m,
    detectedYear: compact.y,
    detectedRoster: compact.c.map((item) => ({
      rowNumber: item.r,
      name: item.n,
      nip: null,
    })),
    matchedRowNumber: compact.r,
    matchedRowName: compact.n,
    matchedRowNip: compact.p,
    matchedRowFound: compact.f,
    neighborRowAboveName: compact.a,
    neighborRowBelowName: compact.b,
    reportedOffTotal: compact.l,
    firstDayOfMonthHeader: compact.h,
    rawShiftSequence,
    legend: compact.g.map((item) => ({ color: item.c, label: item.l })),
    entries,
  };
}

function buildGeminiSchedulePrompt(
  profile: ScheduleProfile,
  targetMonth?: string,
  correctionInstruction?: string,
): string {
  const variations = getCoreNameVariations(profile);
  const aliasesText = variations.length > 0 ? variations.join("|") : "-";
  const rowHint =
    profile.rowNumber !== null && profile.rowNumber !== undefined
      ? `NO=${profile.rowNumber}`
      : "NO=auto";

  const lines = [
    "OCR tabel Jadwal Dinas RS (Indonesia). Ekstrak HANYA 1 baris target.",
    `Target: nama="${profile.fullName || "-"}", alias="${aliasesText}", ${rowHint}, nip="${profile.nip || "-"}", unit="${profile.unitName || "-"}"${targetMonth ? `, bulan=${targetMonth}` : ""}.`,
    "Aturan:",
    "1. Tentukan orientasi o (u/cw/ccw/180). Cari baris target (abaikan gelar Ns./S.Kep/A.Md.Kep & kapitalisasi); jika nomor baris bergeser, prioritaskan nama. Salin nama asli foto ke n. Catat tetangga atas (a) & bawah (b) untuk mengunci lurus kolom.",
    "2. Jika cocok: f=true, c=[] (JANGAN salin pegawai lain). Jika tidak ketemu: f=false, s=[], isi c=[{r,n}] daftar baris nama di foto tanpa shift.",
    "3. Baca header angka tgl 1..31 berurutan kiri->kanan agar tidak bergeser 1 hari. Isi h=hari tgl 1 (MG/SN/SL/RB/KM/JM/SB), l=angka kolom Σ Libur.",
    '4. Isi s=[{d,v}] dengan kode P, S, M, L, C, T, MN, atau "" jika kosong/tak terbaca (JANGAN mengarang). Manfaatkan warna merah/kuning sel bila menandai L/C. Hanya isi x bila sel punya tugas tambahan/warna khusus (pink=PJ Shift, biru/toska=Code Blue/Oncall), u=tgl buram/ragu, w=tgl coretan pulpen, g=legenda warna.',
    "5. Cek silang jumlah L dengan l sebelum menjawab.",
  ];

  if (correctionInstruction) {
    lines.push(`Koreksi: ${correctionInstruction}`);
  }

  return lines.join("\n");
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

function isLiteModel(modelName: string): boolean {
  return modelName.toLowerCase().includes("lite");
}

function isLegacyBudgetThinkingModel(modelName: string): boolean {
  return /^gemini-2\.5/i.test(modelName.trim());
}

function buildGenerationConfig(
  modelName: string,
  options: { useThinking: boolean; useMediaResolution: boolean },
) {
  const thinkingConfig = options.useThinking
    ? isLegacyBudgetThinkingModel(modelName)
      ? { thinkingBudget: 768 }
      : { thinkingLevel: "LOW" }
    : undefined;

  return {
    temperature: 0,
    maxOutputTokens: 2048,
    responseMimeType: "application/json",
    responseSchema: COMPACT_GEMINI_RESPONSE_SCHEMA,
    ...(options.useMediaResolution ? { mediaResolution: "MEDIA_RESOLUTION_HIGH" } : {}),
    ...(thinkingConfig ? { thinkingConfig } : {}),
  };
}

function isUnsupportedConfigParamError(errText: string): boolean {
  return /thinking|media.?resolution|unknown name|cannot find field|not supported|invalid.*config/i.test(
    errText,
  );
}

interface SingleCallUsage {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
}

async function callGeminiWithDeadline(params: {
  apiKey: string;
  candidateModels: string[];
  mimeType: string;
  base64Data: string;
  prompt: string;
  deadlineMs: number;
}): Promise<{
  result: GeminiScheduleParseResult;
  modelUsed: string;
  usage: SingleCallUsage;
  apiCalls: number;
}> {
  const { apiKey, candidateModels, mimeType, base64Data, prompt, deadlineMs } = params;

  let sawRateLimit = false;
  let sawBusyOrTimeout = false;
  let sawInvalidOutput = false;
  let apiCalls = 0;

  modelLoop: for (let index = 0; index < candidateModels.length; index += 1) {
    const rawModel = candidateModels[index] ?? "";
    const cleanModel = rawModel.trim().replace(/^models\//i, "");
    if (!cleanModel) continue;

    const isPrimary = index === 0;
    const perModelTimeoutCap = index === 0 ? 22_000 : index === 1 ? 16_000 : 12_000;
    const maxAttempts = isPrimary ? 2 : 1;
    let allowThinking = !isLiteModel(cleanModel);
    let allowMediaResolution = true;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 4_000) {
        console.warn("[Gemini Vision] Sisa waktu kurang dari 4000ms, menghentikan fallback loop.");
        sawBusyOrTimeout = true;
        break modelLoop;
      }

      const timeoutMs = Math.max(3_500, Math.min(perModelTimeoutCap, remainingMs - 1_000));
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

      const executeRequest = async (opts: {
        useThinking: boolean;
        useMediaResolution: boolean;
      }): Promise<Response> => {
        apiCalls += 1;
        const controller = new AbortController();
        const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await fetch(endpoint, {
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
              generationConfig: buildGenerationConfig(cleanModel, opts),
            }),
          });
        } finally {
          clearTimeout(timeoutHandle);
        }
      };

      let response: Response;
      try {
        response = await executeRequest({
          useThinking: allowThinking,
          useMediaResolution: allowMediaResolution,
        });

        // Graceful parameter compatibility: jika model menolak thinkingConfig/mediaResolution (HTTP 400),
        // ulangi 1x ke model yang sama tanpa parameter opsional yang tidak didukung.
        if (response.status === 400 && (allowThinking || allowMediaResolution)) {
          const errPreview = await response.text().catch(() => "");
          if (isUnsupportedConfigParamError(errPreview)) {
            const mentionsThinking = /thinking/i.test(errPreview);
            const mentionsMediaRes = /media.?resolution/i.test(errPreview);
            if (mentionsThinking) allowThinking = false;
            if (mentionsMediaRes) allowMediaResolution = false;
            if (!mentionsThinking && !mentionsMediaRes) {
              allowThinking = false;
              allowMediaResolution = false;
            }

            console.warn(
              `[Gemini Vision] Model ${cleanModel} menolak parameter opsional (HTTP 400), mengulang dengan thinking=${allowThinking} mediaRes=${allowMediaResolution}.`,
            );

            if (deadlineMs - Date.now() >= 4_000) {
              response = await executeRequest({
                useThinking: allowThinking,
                useMediaResolution: allowMediaResolution,
              });
            }
          } else {
            // Error 400 permanen (mis. gambar korup / API key tidak valid) -> fail fast tanpa fallback.
            console.error(
              `[Gemini Vision] Error klien permanen pada model ${cleanModel} (HTTP 400):`,
              errPreview.slice(0, 240),
            );
            throw new GeminiParseError(
              "Foto tidak dapat diproses oleh layanan pembaca jadwal. Coba pilih ulang foto yang jelas.",
              "GEMINI_FATAL_ERROR",
              400,
            );
          }
        }
      } catch (err) {
        if (err instanceof GeminiParseError) {
          throw err;
        }
        const isTimeout = err instanceof Error && err.name === "AbortError";
        console.warn(
          `[Gemini Vision] Model ${cleanModel} percobaan ${attempt} gagal (${isTimeout ? "timeout" : "network_error"}).`,
        );
        sawBusyOrTimeout = true;
        if (isPrimary && attempt < maxAttempts && deadlineMs - Date.now() > 24_000) {
          await sleep(1_200);
          continue;
        }
        break;
      }

      if (!response.ok) {
        const status = response.status;
        if (status === 400 || status === 401 || status === 403) {
          const errDetail = await response.text().catch(() => "");
          console.error(
            `[Gemini Vision] Error fatal pada model ${cleanModel} (HTTP ${status}):`,
            errDetail.slice(0, 240),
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
          break;
        }

        if (status === 404) {
          sawBusyOrTimeout = true;
          break;
        }

        if (status === 503 || status === 500 || status === 502 || status === 504) {
          sawBusyOrTimeout = true;
          if (isPrimary && attempt < maxAttempts && deadlineMs - Date.now() > 24_000) {
            await sleep(1_200);
            continue;
          }
          break;
        }

        sawBusyOrTimeout = true;
        break;
      }

      let json: {
        candidates?: Array<{
          finishReason?: string;
          content?: { parts?: Array<{ text?: string }> };
        }>;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          thoughtsTokenCount?: number;
          totalTokenCount?: number;
        };
      };
      try {
        json = (await response.json()) as typeof json;
      } catch {
        console.warn(
          `[Gemini Vision] Model ${cleanModel} mengembalikan body non-JSON, lanjut fallback.`,
        );
        sawInvalidOutput = true;
        break;
      }

      const candidate = json.candidates?.[0];
      const rawText = candidate?.content?.parts?.find((part) => typeof part.text === "string")?.text;
      if (!rawText) {
        console.warn(
          `[Gemini Vision] Model ${cleanModel} mengembalikan respons kosong (finishReason=${candidate?.finishReason ?? "unknown"}), lanjut fallback.`,
        );
        sawInvalidOutput = true;
        break;
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(rawText);
      } catch {
        console.warn(
          `[Gemini Vision] Model ${cleanModel} mengembalikan JSON terpotong/korup (finishReason=${candidate?.finishReason ?? "unknown"}), lanjut fallback.`,
        );
        sawInvalidOutput = true;
        break;
      }

      const validated = CompactGeminiResponseSchema.safeParse(parsedJson);
      if (!validated.success) {
        console.warn(
          `[Gemini Vision] Model ${cleanModel} tidak sesuai skema OCR, lanjut fallback.`,
        );
        sawInvalidOutput = true;
        break;
      }

      const usage: SingleCallUsage = {
        promptTokens: json.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: json.usageMetadata?.candidatesTokenCount ?? 0,
        thinkingTokens: json.usageMetadata?.thoughtsTokenCount ?? 0,
        totalTokens: json.usageMetadata?.totalTokenCount ?? 0,
      };

      return {
        result: expandCompactGeminiResult(validated.data),
        modelUsed: cleanModel,
        usage,
        apiCalls,
      };
    }
  }

  if (sawRateLimit && !sawBusyOrTimeout && !sawInvalidOutput) {
    throw new GeminiParseError(
      "Permintaan sedang terlalu banyak. Tunggu sebentar lalu coba lagi ya.",
      "RATE_LIMITED",
      429,
    );
  }

  if (sawInvalidOutput && !sawBusyOrTimeout && !sawRateLimit) {
    throw new GeminiParseError(
      "Hasil pembacaan foto belum valid atau tidak lengkap. Coba foto ulang yang lebih terang dan fokus.",
      "INVALID_GEMINI_JSON",
      400,
    );
  }

  throw new GeminiParseError(
    "Layanan pembaca jadwal sedang sibuk. Tunggu 15-30 detik lalu coba lagi ya.",
    "SERVICE_BUSY",
    503,
  );
}

export interface ExtractionAnomaliesReport {
  suspicious: boolean;
  needsSelfCorrection: boolean;
  hasLoopPattern: boolean;
  hasOffTotalMismatch: boolean;
  reasons: string[];
  countL: number;
  countS: number;
  nonEmptyCount: number;
  distinctCount: number;
}

function hasRepeatingSubsequence(sequence: string[]): boolean {
  if (sequence.length < 15) return false;
  for (let len = 4; len <= 6; len += 1) {
    for (let start = 0; start <= sequence.length - len * 3; start += 1) {
      const pattern = sequence.slice(start, start + len).join(",");
      let repeats = 1;
      for (let pos = start + len; pos + len <= sequence.length; pos += len) {
        if (sequence.slice(pos, pos + len).join(",") === pattern) {
          repeats += 1;
        } else {
          break;
        }
      }
      if (repeats >= 3) {
        return true;
      }
    }
  }
  return false;
}

export function detectExtractionAnomalies(
  parsed: GeminiScheduleParseResult,
  expectedDaysCount: number,
): ExtractionAnomaliesReport {
  const sorted = [...parsed.entries].sort((a, b) => a.day - b.day);
  const codes = sorted
    .map((e) => normalizeShiftCode(e.shift))
    .filter((c) => c !== "");

  const nonEmptyCount = codes.length;
  const countL = codes.filter((c) => c === "L").length;
  const countS = codes.filter((c) => c === "S").length;
  const distinctCount = new Set(codes).size;

  const reasons: string[] = [];
  const hasLoopPattern = hasRepeatingSubsequence(codes);
  if (hasLoopPattern) {
    reasons.push("terdeteksi pola shift berulang identik >= 3x berturut-turut");
  }

  if (parsed.matchedRowFound && nonEmptyCount >= 14 && distinctCount <= 2) {
    reasons.push(`hanya terbaca ${distinctCount} jenis shift dari ${nonEmptyCount} hari`);
  }

  const hasOffTotalMismatch =
    parsed.reportedOffTotal !== null && countL !== parsed.reportedOffTotal;
  if (hasOffTotalMismatch) {
    reasons.push(
      `jumlah L terbaca ${countL} hari berbeda dengan Σ Libur (${parsed.reportedOffTotal})`,
    );
  }

  if (expectedDaysCount >= 28 && nonEmptyCount < 20) {
    reasons.push(`hanya ${nonEmptyCount} dari ${expectedDaysCount} hari terisi`);
  }

  if (countS === 0 && nonEmptyCount >= 20 && hasLoopPattern) {
    reasons.push("shift S (Siang) nol total dengan pola simetris mencurigakan");
  }

  return {
    suspicious: reasons.length > 0,
    needsSelfCorrection: hasOffTotalMismatch || hasLoopPattern,
    hasLoopPattern,
    hasOffTotalMismatch,
    reasons,
    countL,
    countS,
    nonEmptyCount,
    distinctCount,
  };
}

function scoreExtractionResult(
  parsed: GeminiScheduleParseResult,
  expectedDaysCount: number,
): number {
  const report = detectExtractionAnomalies(parsed, expectedDaysCount);
  let score = 0;
  if (parsed.matchedRowFound) score += 50;
  if (parsed.reportedOffTotal !== null) {
    const diff = Math.abs(report.countL - parsed.reportedOffTotal);
    score += diff === 0 ? 40 : -diff * 6;
  }
  if (report.hasLoopPattern) score -= 45;
  score += Math.min(31, report.nonEmptyCount);
  if (report.countS > 0) score += 10;
  if (report.distinctCount >= 3) score += 10;
  return score;
}

export async function parseScheduleImagesWithGemini(params: {
  images: Array<{ mimeType: string; base64Data: string }>;
  profile: ScheduleProfile;
  targetMonth?: string;
}): Promise<{
  results: GeminiScheduleParseResult[];
  usedLiteFallback: boolean;
  usage: GeminiUsageStats;
}> {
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

  const initialPasses = await Promise.all(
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

  const expectedDaysCount =
    params.targetMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.targetMonth)
      ? getDaysInYyyyMm(params.targetMonth)
      : 30;

  const usage: GeminiUsageStats = {
    promptTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    apiCalls: 0,
    modelsUsed: [],
  };

  const recordUsage = (pass: {
    modelUsed: string;
    usage: SingleCallUsage;
    apiCalls: number;
  }) => {
    usage.promptTokens += pass.usage.promptTokens;
    usage.outputTokens += pass.usage.outputTokens;
    usage.thinkingTokens += pass.usage.thinkingTokens;
    usage.totalTokens += pass.usage.totalTokens;
    usage.apiCalls += pass.apiCalls;
    if (!usage.modelsUsed.includes(pass.modelUsed)) {
      usage.modelsUsed.push(pass.modelUsed);
    }
  };

  for (const pass of initialPasses) {
    recordUsage(pass);
  }

  let usedLiteFallback = initialPasses.some((p) => isLiteModel(p.modelUsed));
  const finalResults: GeminiScheduleParseResult[] = [];

  for (let i = 0; i < initialPasses.length; i += 1) {
    const pass1 = initialPasses[i]!;
    const img = params.images[i]!;
    const expectedForImage = params.images.length === 1 ? expectedDaysCount : 15;
    const anomalies1 = detectExtractionAnomalies(pass1.result, expectedForImage);

    let chosen = pass1.result;
    let chosenModel = pass1.modelUsed;
    let didSelfCorrect = false;
    let nameCheck = scoreNameMatch(chosen.matchedRowName, params.profile, chosen.matchedRowNip);

    // Kasus A: AI salah pilih baris atau belum ketemu -> Targeted Self-Correction (maks 1x)
    if ((!chosen.matchedRowFound || !nameCheck.matched) && deadlineMs - Date.now() >= 16_000) {
      const rosterMatch =
        chosen.detectedRoster.length > 0
          ? findBestRosterMatch(chosen.detectedRoster, params.profile)
          : null;

      const targetedInstruction = rosterMatch
        ? `Baris sebelumnya salah. Target sebenarnya ada di NO ${rosterMatch.entry.rowNumber} ("${rosterMatch.entry.name}"). Baca ulang HANYA baris NO ${rosterMatch.entry.rowNumber} tgl 1..${expectedDaysCount}.`
        : chosen.matchedRowFound && !nameCheck.matched
          ? `Baris "${chosen.matchedRowName ?? "?"}" BUKAN target. Cari ulang nama target di seluruh tabel; jika tidak ada, set f=false, s=[], dan isi c=[{r,n}].`
          : null;

      if (targetedInstruction) {
        didSelfCorrect = true;
        try {
          const correctionModels = [
            pass1.modelUsed,
            ...candidateModels.filter((m) => m !== pass1.modelUsed),
          ];
          const passTargeted = await callGeminiWithDeadline({
            apiKey,
            candidateModels: correctionModels,
            mimeType: img.mimeType,
            base64Data: img.base64Data,
            prompt: buildGeminiSchedulePrompt(
              params.profile,
              params.targetMonth,
              targetedInstruction,
            ),
            deadlineMs,
          });
          recordUsage(passTargeted);
          if (isLiteModel(passTargeted.modelUsed)) {
            usedLiteFallback = true;
          }
          const targetedCheck = scoreNameMatch(
            passTargeted.result.matchedRowName,
            params.profile,
            passTargeted.result.matchedRowNip,
          );
          if (passTargeted.result.matchedRowFound && targetedCheck.matched) {
            chosen = passTargeted.result;
            chosenModel = passTargeted.modelUsed;
            nameCheck = targetedCheck;
          }
        } catch (err) {
          console.warn(
            "[Gemini Vision] Targeted row self-correction gagal:",
            err instanceof Error ? err.message : "unknown",
          );
        }
      }
    }

    // Kasus B: Auto Self-Correction Pass untuk Σ Libur / loop (maksimal 1x jika sisa budget waktu >= 18 detik)
    if (
      !didSelfCorrect &&
      params.images.length === 1 &&
      chosen.matchedRowFound &&
      nameCheck.matched &&
      anomalies1.needsSelfCorrection &&
      deadlineMs - Date.now() >= 18_000
    ) {
      didSelfCorrect = true;
      const correctionInstruction = [
        `Pembacaan awal menghasilkan ${anomalies1.countL} L (${anomalies1.reasons.join("; ")}), sedangkan Σ Libur=${pass1.result.reportedOffTotal ?? "?"}.`,
        `Periksa ulang baris NO ${pass1.result.matchedRowNumber ?? "?"} antara "${pass1.result.neighborRowAboveName ?? "?"}" dan "${pass1.result.neighborRowBelowName ?? "?"}" untuk tgl 1..${expectedDaysCount}.`,
      ].join(" ");

      try {
        const correctionModels = [
          chosenModel,
          ...candidateModels.filter((m) => m !== chosenModel),
        ];
        const pass2 = await callGeminiWithDeadline({
          apiKey,
          candidateModels: correctionModels,
          mimeType: img.mimeType,
          base64Data: img.base64Data,
          prompt: buildGeminiSchedulePrompt(
            params.profile,
            params.targetMonth,
            correctionInstruction,
          ),
          deadlineMs,
        });
        recordUsage(pass2);

        if (isLiteModel(pass2.modelUsed)) {
          usedLiteFallback = true;
        }

        const pass2NameCheck = scoreNameMatch(
          pass2.result.matchedRowName,
          params.profile,
          pass2.result.matchedRowNip,
        );
        const score1 = scoreExtractionResult(chosen, expectedForImage);
        const score2 = scoreExtractionResult(pass2.result, expectedForImage);
        if (pass2.result.matchedRowFound && pass2NameCheck.matched && score2 >= score1) {
          chosen = pass2.result;
          chosenModel = pass2.modelUsed;
          nameCheck = pass2NameCheck;
        }
      } catch (err) {
        console.warn(
          "[Gemini Vision] Self-correction pass gagal, menggunakan hasil percobaan pertama:",
          err instanceof Error ? err.message : "unknown",
        );
      }
    }

    // Kasus C: Anti-Halusinasi Gate — tolak hasil jika nama target sama sekali tidak cocok / tidak ditemukan
    if (!chosen.matchedRowFound || !nameCheck.matched) {
      throw new GeminiParseError(
        `Nama '${params.profile.fullName || "(belum diatur)"}'${params.profile.rowNumber ? ` (No. Urut ${params.profile.rowNumber})` : ""} tidak ditemukan pada foto jadwal ini. Pastikan foto tidak terpotong di kolom nama/NO, orientasi sudah mendatar, dan ejaan Nama Lengkap atau Variasi Nama di Profil sudah sesuai kertas jadwal.`,
        "TARGET_ROW_NOT_FOUND",
        422,
      );
    }

    finalResults.push(chosen);
  }

  return { results: finalResults, usedLiteFallback, usage };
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
  usedLiteFallback?: boolean;
}): ScheduleDraftResult {
  const { parsedResults, targetMonth, usedLiteFallback = false } = params;
  const warnings: string[] = [];

  if (usedLiteFallback) {
    warnings.push(
      "Pembacaan menggunakan mode cadangan karena layanan utama sedang padat. Mohon periksa kembali tiap kotak tanggal ya.",
    );
  }

  let detectedYear: number | null = null;
  let detectedMonth: number | null = null;
  let matchedRowFound = false;
  let matchedRowName: string | null = null;
  let matchedRowNip: string | null = null;
  let reportedOffTotal: number | null = null;
  let firstDayOfMonthHeader: string | null = null;
  const legendMap = new Map<string, ScheduleLegendItem>();

  const mergedEntries = new Map<number, GeminiScheduleParseResult["entries"][number]>();

  let detectedRowNumber: number | null = null;

  for (const res of parsedResults) {
    if (res.matchedRowFound) {
      matchedRowFound = true;
      matchedRowName = matchedRowName ?? res.matchedRowName;
      matchedRowNip = matchedRowNip ?? res.matchedRowNip;
      detectedRowNumber = detectedRowNumber ?? extractRowNumberDigits(res.matchedRowNumber);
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
        customColor: null,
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
        customColor: null,
        confidence: "low",
        hasHandwrittenRevision: false,
        note: null,
      });
    }
  }

  const days = normalizeDaysForMonth(resolvedMonth, rawDays);

  if (
    matchedRowFound &&
    params.profile.rowNumber !== null &&
    params.profile.rowNumber !== undefined &&
    detectedRowNumber !== null &&
    detectedRowNumber !== params.profile.rowNumber
  ) {
    warnings.push(
      `Nama ${matchedRowName ?? params.profile.fullName} bulan ini ditemukan di urutan NO ${detectedRowNumber}, berbeda dari No. Urut ${params.profile.rowNumber} di profil. Jadwal tetap dibaca dari baris yang benar — kamu bisa memperbarui No. Urut di Profil jika posisinya berubah permanen.`,
    );
  }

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
