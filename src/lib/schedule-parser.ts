import * as XLSX from "xlsx";
import { getGeminiConfig } from "./env";
import {
  extractRowNumberDigits,
  findBestRosterMatch,
  getCoreNameVariations,
  scoreNameMatch,
} from "./schedule-matcher";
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

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    imageOrientation: {
      type: "STRING",
      enum: ["upright", "rotated_90_cw", "rotated_90_ccw", "rotated_180"],
    },
    detectedMonth: { type: "INTEGER", nullable: true },
    detectedYear: { type: "INTEGER", nullable: true },
    detectedRoster: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          rowNumber: { type: "STRING" },
          name: { type: "STRING" },
          nip: { type: "STRING", nullable: true },
        },
        required: ["rowNumber", "name", "nip"],
      },
    },
    matchedRowNumber: { type: "STRING", nullable: true },
    matchedRowName: { type: "STRING", nullable: true },
    matchedRowNip: { type: "STRING", nullable: true },
    matchedRowFound: { type: "BOOLEAN" },
    neighborRowAboveName: { type: "STRING", nullable: true },
    neighborRowBelowName: { type: "STRING", nullable: true },
    reportedOffTotal: { type: "INTEGER", nullable: true },
    firstDayOfMonthHeader: { type: "STRING", nullable: true },
    rawShiftSequence: { type: "STRING" },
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
    "imageOrientation",
    "detectedMonth",
    "detectedYear",
    "detectedRoster",
    "matchedRowNumber",
    "matchedRowName",
    "matchedRowNip",
    "matchedRowFound",
    "neighborRowAboveName",
    "neighborRowBelowName",
    "reportedOffTotal",
    "firstDayOfMonthHeader",
    "rawShiftSequence",
    "legend",
    "entries",
  ],
} as const;

function buildGeminiSchedulePrompt(
  profile: ScheduleProfile,
  targetMonth?: string,
  correctionInstruction?: string,
): string {
  const variations = getCoreNameVariations(profile);
  const aliasesText =
    variations.length > 0 ? variations.join(" | ") : "(tidak ada alias tambahan)";
  const targetRowStr =
    profile.rowNumber !== null && profile.rowNumber !== undefined
      ? String(profile.rowNumber)
      : "Tidak dikunci";
  const monthHint = targetMonth ? `Petunjuk bulan yang sedang dibuka user: ${targetMonth}.` : "";

  return [
    "Kamu adalah AI Vision Specialist pembaca tabel Jadwal Dinas Rumah Sakit di Indonesia dengan akurasi sangat tinggi (Document AI).",
    "Gambar dapat berupa foto kertas jadwal cetak (mungkin melengkung atau ada coretan pulpen revisi), screenshot/foto miring layar laptop (WPS Office / Excel), atau foto yang terputar 90 derajat.",
    "",
    "ORIENTASI GAMBAR:",
    "- Pertama, tentukan imageOrientation ('upright', 'rotated_90_cw', 'rotated_90_ccw', atau 'rotated_180').",
    "- Jika gambar tampak terputar 90 derajat, tetap baca searah aliran tabel: NO -> NAMA LENGKAP -> NIP -> TANGGAL 1..31 -> Σ Libur.",
    "",
    "IDENTITAS TARGET (DUAL-ANCHOR):",
    `- TARGET_FULL_NAME: "${profile.fullName || "(belum diisi)"}"`,
    `- TARGET_ALIASES: ${aliasesText}`,
    `- TARGET_ROW_NUMBER: ${targetRowStr}`,
    `- TARGET_NIP: "${profile.nip || "Tidak diisi / bisa kosong di kertas"}"`,
    `- Unit/Ruangan: "${profile.unitName || "(opsional)"}"`,
    monthHint,
    "",
    "PROTOKOL 5 LANGKAH WAJIB:",
    "1) TRANSKRIPSI ROSTER KIRI (detectedRoster): Baca seluruh daftar baris perawat pada sisi kiri tabel (NO, NAMA LENGKAP, NIP) dari baris pertama sampai terakhir secara jujur sesuai foto.",
    "2) KUNCI BARIS DUAL-ANCHOR (No. Urut + Verifikasi Nama):",
    `   - ${profile.rowNumber ? `Karena TARGET_ROW_NUMBER = ${profile.rowNumber}, periksa PERTAMA KALI baris dengan kolom NO = ${profile.rowNumber}. Baca nama yang tercetak di sebelahnya. Jika cocok dengan TARGET_FULL_NAME / TARGET_ALIASES (abaikan huruf besar/kecil, tanda baca, dan gelar seperti Ns., S.Kep, A.Md.Kep, STr.Kep), KUNCI baris tersebut!` : "Karena TARGET_ROW_NUMBER tidak dikunci, cari di seluruh detectedRoster baris yang paling cocok secara ketat dengan TARGET_FULL_NAME, TARGET_ALIASES, atau TARGET_NIP."}`,
    `   - ${profile.rowNumber ? `Jika nama di baris NO = ${profile.rowNumber} ternyata milik orang lain (urutan bergeser), JANGAN mengambil jadwal orang lain! Cari di seluruh detectedRoster baris mana yang namanya benar-benar cocok dengan TARGET_FULL_NAME / TARGET_ALIASES.` : ""}`,
    "   - LARANGAN KERAS HALUSINASI: Jika tidak ada baris di detectedRoster yang namanya benar-benar cocok dengan target, WAJIB set matchedRowFound: false, matchedRowNumber: null, matchedRowName: null, dan entries: []. DILARANG mengarang baris atau menebak baris perawat lain!",
    "   - matchedRowName WAJIB disalin PERSIS seperti yang tercetak di foto (JANGAN copy-paste dari prompt).",
    "3) KUNCI GARIS HORIZONTAL DENGAN BARIS TETANGGA: Catat neighborRowAboveName (1 baris di atas target) dan neighborRowBelowName (1 baris di bawah target) agar mata tetap di 1 jalur horizontal dari tanggal 1 sampai terakhir (perhatikan celah baris kosong antar tim).",
    "4) BACA Σ LIBUR & TELUSURI 31 KOLOM SEL DEMI SEL: Baca angka paling kanan Σ Libur ke reportedOffTotal, lalu salin setiap sel tanggal 1..30/31 ke rawShiftSequence (dipisah koma) dan entries. Perhatikan SEMUA kode shift valid: P, S, M, L, C, T, MN, atau '' jika kosong. JANGAN mengabaikan huruf S dan JANGAN mengarang pola berulang! Bedakan warna latar kolom NIP (abaikan) dengan warna latar sel tanggal (pink/magenta = PJ Shift, biru/cyan/toska = Tim Code Blue / Oncall sesuai legenda).",
    "5) CEK SILANG MANDIRI: Cocokkan jumlah 'L' pada transkripsimu dengan reportedOffTotal, dan pastikan matchedRowName adalah teks asli dari foto.",
    correctionInstruction ? `\nINSTRUKSI KOREKSI KHUSUS:\n${correctionInstruction}` : "",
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

function isLiteModel(modelName: string): boolean {
  return modelName.toLowerCase().includes("lite");
}

function buildGenerationConfig(useThinking: boolean) {
  return {
    temperature: 0,
    topP: 0.95,
    maxOutputTokens: 8192,
    responseMimeType: "application/json",
    responseSchema: GEMINI_RESPONSE_SCHEMA,
    ...(useThinking ? { thinkingConfig: { thinkingBudget: 2048 } } : {}),
  };
}

async function callGeminiWithDeadline(params: {
  apiKey: string;
  candidateModels: string[];
  mimeType: string;
  base64Data: string;
  prompt: string;
  deadlineMs: number;
}): Promise<{ result: GeminiScheduleParseResult; modelUsed: string }> {
  const { apiKey, candidateModels, mimeType, base64Data, prompt, deadlineMs } = params;

  let sawRateLimit = false;
  let sawBusyOrTimeout = false;

  modelLoop: for (let index = 0; index < candidateModels.length; index += 1) {
    const rawModel = candidateModels[index] ?? "";
    const cleanModel = rawModel.trim().replace(/^models\//i, "");
    if (!cleanModel) continue;

    const isPrimary = index === 0;
    const maxAttempts = isPrimary ? 2 : 1;
    let allowThinking = !isLiteModel(cleanModel);

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs < 4_000) {
        console.warn("[Gemini Vision] Sisa waktu kurang dari 4000ms, menghentikan fallback loop.");
        sawBusyOrTimeout = true;
        break modelLoop;
      }

      const timeoutMs = Math.min(18_000, remainingMs);
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

      const executeRequest = async (useThinking: boolean): Promise<Response> => {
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
              generationConfig: buildGenerationConfig(useThinking),
            }),
          });
        } finally {
          clearTimeout(timeoutHandle);
        }
      };

      let response: Response;
      try {
        response = await executeRequest(allowThinking);

        // Graceful Compatibility: jika model mengembalikan 400 saat thinkingConfig aktif, ulangi tanpa thinkingConfig.
        if (response.status === 400 && allowThinking) {
          const errPreview = await response.text().catch(() => "");
          console.warn(
            `[Gemini Vision] Model ${cleanModel} menolak thinkingConfig (HTTP 400), mengulang tanpa thinkingConfig:`,
            errPreview.slice(0, 160),
          );
          allowThinking = false;
          if (deadlineMs - Date.now() >= 4_000) {
            response = await executeRequest(false);
          }
        }
      } catch (err) {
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
      return { result: validated.data, modelUsed: cleanModel };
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
}): Promise<{ results: GeminiScheduleParseResult[]; usedLiteFallback: boolean }> {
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
    let finalAnomalies = anomalies1;
    let nameCheck = scoreNameMatch(chosen.matchedRowName, params.profile, chosen.matchedRowNip);

    // Kasus A: AI salah pilih baris (atau tidak ketemu), tapi target sebenarnya ada di detectedRoster -> Targeted Self-Correction
    if ((!chosen.matchedRowFound || !nameCheck.matched) && chosen.detectedRoster.length > 0) {
      const rosterMatch = findBestRosterMatch(chosen.detectedRoster, params.profile);
      if (rosterMatch && deadlineMs - Date.now() >= 16_000) {
        didSelfCorrect = true;
        const targetedInstruction = [
          `Pada pembacaan sebelumnya kamu salah memilih baris "${chosen.matchedRowName ?? "(tidak terbaca)"}".`,
          `Berdasarkan daftar baris yang terbaca di foto, target sebenarnya ada di baris NO ${rosterMatch.entry.rowNumber} bernama "${rosterMatch.entry.name}".`,
          `Baca ulang HANYA baris NO ${rosterMatch.entry.rowNumber} dari tanggal 1 sampai tanggal terakhir.`,
        ].join(" ");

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
            finalAnomalies = detectExtractionAnomalies(chosen, expectedForImage);
          }
        } catch (err) {
          console.warn(
            "[Gemini Vision] Targeted row self-correction gagal:",
            err instanceof Error ? err.message : "unknown",
          );
        }
      }
    }

    // Auto Self-Correction Pass untuk Σ Libur / loop (maksimal 1x jika sisa budget waktu >= 18 detik)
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
        `Pembacaan sebelumnya menghasilkan ${anomalies1.countL} hari L dengan urutan "${pass1.result.rawShiftSequence}" (${anomalies1.reasons.join("; ")}),`,
        `padahal kolom Σ Libur di baris nomor ${pass1.result.matchedRowNumber ?? "?"} tertulis ${pass1.result.reportedOffTotal ?? "tidak terbaca"}.`,
        `Baca ulang secara sangat cermat baris "${pass1.result.matchedRowName ?? params.profile.fullName}"`,
        `di antara "${pass1.result.neighborRowAboveName ?? "?"}" (atas) dan "${pass1.result.neighborRowBelowName ?? "?"}" (bawah) untuk setiap tanggal 1..${expectedDaysCount}.`,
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
          finalAnomalies = detectExtractionAnomalies(chosen, expectedForImage);
        }
      } catch (err) {
        console.warn(
          "[Gemini Vision] Self-correction pass gagal, menggunakan hasil percobaan pertama:",
          err instanceof Error ? err.message : "unknown",
        );
      }
    }

    console.info("[Gemini Vision] Extraction summary:", {
      imageIndex: i,
      modelUsed: chosenModel,
      detectedOrientation: chosen.imageOrientation,
      targetRowNumber: params.profile.rowNumber,
      matchedRowNumber: chosen.matchedRowNumber,
      nameMatchScore: nameCheck.score,
      rosterCount: chosen.detectedRoster.length,
      countL: finalAnomalies.countL,
      reportedOffTotal: chosen.reportedOffTotal,
      didSelfCorrect,
      anomalies: finalAnomalies.reasons,
    });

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

  return { results: finalResults, usedLiteFallback };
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
