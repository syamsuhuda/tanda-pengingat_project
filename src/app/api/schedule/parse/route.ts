import crypto from "node:crypto";
import { handleRouteError, jsonError, jsonOk, withNoStore } from "@/lib/api-helpers";
import { getGeminiConfig } from "@/lib/env";
import { getRedis } from "@/lib/redis";
import { normalizeNipDigits, normalizePersonName } from "@/lib/schedule-matcher";
import {
  crossValidateAndBuildDraft,
  GeminiParseError,
  parseExcelScheduleBuffer,
  PARSER_SCHEMA_VERSION,
  parseScheduleImagesWithGemini,
  type ScheduleDraftResult,
} from "@/lib/schedule-parser";
import { computeShiftCounts, type ShiftCountsSummary } from "@/lib/schedule-schema";
import { getScheduleProfile } from "@/lib/schedule-store";
import { hasScheduleAccess } from "@/lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

const PARSE_CACHE_TTL_SECONDS = 20 * 60; // 20 menit

interface CachedImageParsePayload {
  draft: ScheduleDraftResult;
  counts: ShiftCountsSummary;
  modelsUsed: string[];
}

function buildParseCacheKey(params: {
  imageBuffers: Array<{ mimeType: string; buffer: Buffer }>;
  normalizedTargetName: string;
  normalizedAliases: string[];
  rowNumber: number | null;
  normalizedNip: string;
  targetMonth: string | undefined;
  activeModelPrimary: string;
}): string {
  const hash = crypto.createHash("sha256");
  hash.update(`schema:${PARSER_SCHEMA_VERSION}\n`);
  hash.update(`model:${params.activeModelPrimary}\n`);
  hash.update(`name:${params.normalizedTargetName}\n`);
  hash.update(`aliases:${params.normalizedAliases.join("|")}\n`);
  hash.update(`row:${params.rowNumber ?? ""}\n`);
  hash.update(`nip:${params.normalizedNip}\n`);
  hash.update(`month:${params.targetMonth ?? ""}\n`);
  for (const img of params.imageBuffers) {
    hash.update(`img:${img.mimeType}:${img.buffer.byteLength}:`);
    hash.update(img.buffer);
    hash.update("\n");
  }
  return `schedule:parse_cache:${hash.digest("hex")}`;
}

function isTruthyFlag(val: FormDataEntryValue | string | null): boolean {
  if (typeof val !== "string") return false;
  const cleaned = val.trim().toLowerCase();
  return cleaned === "1" || cleaned === "true" || cleaned === "yes";
}

function parseCachedJson<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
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

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

const MAX_TOTAL_BYTES = 4.2 * 1024 * 1024; // Aman di bawah batas 4.5 MB Vercel

function isExcelFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

export async function POST(request: Request) {
  try {
    const allowed = await hasScheduleAccess(request);
    if (!allowed) {
      return jsonError(
        "Akses tidak diizinkan. Silakan buka lewat tautan jadwal yang dibagikan.",
        "UNAUTHORIZED",
        401,
      );
    }

    const formData = await request.formData();
    const rawFiles = formData.getAll("files");
    const files = rawFiles.filter((item): item is File => item instanceof File && item.size > 0);
    const targetMonthRaw = formData.get("targetMonth");
    const targetMonth =
      typeof targetMonthRaw === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(targetMonthRaw.trim())
        ? targetMonthRaw.trim()
        : undefined;

    if (files.length === 0) {
      return jsonError("Pilih minimal 1 foto jadwal atau 1 file Excel (.xlsx).", "NO_FILES", 400);
    }

    if (files.length > 2) {
      return jsonError(
        "Maksimal 2 foto dalam sekali unggah (misal foto tanggal 1–15 dan 16–31).",
        "TOO_MANY_FILES",
        400,
      );
    }

    const totalSize = files.reduce((sum, f) => sum + f.size, 0);
    if (totalSize > MAX_TOTAL_BYTES) {
      return jsonError(
        "Ukuran file terlalu besar. Coba unggah ulang agar foto otomatis diperkecil terlebih dahulu.",
        "PAYLOAD_TOO_LARGE",
        413,
      );
    }

    const profile = await getScheduleProfile();
    if (!profile.fullName.trim() && !profile.nip.trim()) {
      return jsonError(
        "Nama atau NIP pemilik jadwal belum diatur di dashboard admin. Silakan isi Profil Jadwal Dinas terlebih dahulu.",
        "PROFILE_NOT_CONFIGURED",
        400,
      );
    }

    const firstFile = files[0]!;
    if (files.length === 1 && isExcelFile(firstFile)) {
      const arrayBuf = await firstFile.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      const parsedExcel = parseExcelScheduleBuffer(buffer, profile, targetMonth);
      const draft = crossValidateAndBuildDraft({
        parsedResults: [parsedExcel],
        profile,
        targetMonth,
      });

      return withNoStore(
        jsonOk("File Excel jadwal berhasil dibaca.", {
          sourceType: "excel",
          draft,
          counts: computeShiftCounts(draft.days),
        }),
      );
    }

    // Validasi seluruh file adalah gambar
    for (const file of files) {
      const mime = file.type.toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.has(mime)) {
        return jsonError(
          "Format file belum didukung. Gunakan foto (JPG/PNG/WEBP) atau 1 file Excel (.xlsx).",
          "UNSUPPORTED_MEDIA_TYPE",
          400,
        );
      }
    }

    const startedAtMs = Date.now();
    const requestUrl = new URL(request.url);
    const bypassCache =
      isTruthyFlag(formData.get("force")) ||
      isTruthyFlag(formData.get("bypassCache")) ||
      isTruthyFlag(requestUrl.searchParams.get("force")) ||
      isTruthyFlag(requestUrl.searchParams.get("bypassCache"));

    const imageBuffers = await Promise.all(
      files.map(async (file) => {
        const arrayBuf = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuf);
        return {
          mimeType: file.type === "image/jpg" ? "image/jpeg" : file.type,
          buffer,
        };
      }),
    );

    const { model: activeModelPrimary } = getGeminiConfig();
    const cacheKey = buildParseCacheKey({
      imageBuffers,
      normalizedTargetName: normalizePersonName(profile.fullName),
      normalizedAliases: profile.aliases
        .map((alias) => normalizePersonName(alias))
        .filter((alias) => alias.length > 0)
        .sort(),
      rowNumber: profile.rowNumber ?? null,
      normalizedNip: normalizeNipDigits(profile.nip),
      targetMonth,
      activeModelPrimary,
    });

    if (!bypassCache) {
      try {
        const redis = getRedis();
        const rawCached = await redis.get<unknown>(cacheKey);
        const cached = parseCachedJson<CachedImageParsePayload>(rawCached);
        if (cached && cached.draft && Array.isArray(cached.draft.days) && cached.counts) {
          console.info("[Schedule OCR]", {
            cacheHit: true,
            modelsUsed: cached.modelsUsed ?? [activeModelPrimary],
            durationMs: Date.now() - startedAtMs,
            imageCount: imageBuffers.length,
            totalKb: Math.round(totalSize / 1024),
            promptTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            totalTokens: 0,
          });

          return withNoStore(
            jsonOk("Foto jadwal berhasil dibaca. Silakan periksa kembali sebelum disimpan.", {
              sourceType: "image",
              draft: cached.draft,
              counts: cached.counts,
            }),
          );
        }
      } catch (cacheReadError) {
        console.warn(
          "[Schedule OCR] Gagal membaca cache parse Redis:",
          cacheReadError instanceof Error ? cacheReadError.message : "unknown",
        );
      }
    }

    const images = imageBuffers.map((item) => ({
      mimeType: item.mimeType,
      base64Data: item.buffer.toString("base64"),
    }));

    const {
      results: parsedImages,
      usedLiteFallback,
      usage,
    } = await parseScheduleImagesWithGemini({
      images,
      profile,
      targetMonth,
    });

    const draft = crossValidateAndBuildDraft({
      parsedResults: parsedImages,
      profile,
      targetMonth,
      usedLiteFallback,
    });

    const counts = computeShiftCounts(draft.days);

    if (draft.matchedRowFound) {
      try {
        const redis = getRedis();
        const cachePayload: CachedImageParsePayload = {
          draft,
          counts,
          modelsUsed: usage.modelsUsed,
        };
        await redis.set(cacheKey, JSON.stringify(cachePayload), {
          ex: PARSE_CACHE_TTL_SECONDS,
        });
      } catch (cacheWriteError) {
        console.warn(
          "[Schedule OCR] Gagal menyimpan cache parse Redis:",
          cacheWriteError instanceof Error ? cacheWriteError.message : "unknown",
        );
      }
    }

    console.info("[Schedule OCR]", {
      cacheHit: false,
      bypassCache,
      modelsUsed: usage.modelsUsed,
      apiCalls: usage.apiCalls,
      durationMs: Date.now() - startedAtMs,
      imageCount: images.length,
      totalKb: Math.round(totalSize / 1024),
      promptTokens: usage.promptTokens,
      outputTokens: usage.outputTokens,
      thinkingTokens: usage.thinkingTokens,
      totalTokens: usage.totalTokens,
      flaggedDaysCount: draft.flaggedDays.length,
      warningsCount: draft.warnings.length,
    });

    return withNoStore(
      jsonOk("Foto jadwal berhasil dibaca. Silakan periksa kembali sebelum disimpan.", {
        sourceType: "image",
        draft,
        counts,
      }),
    );
  } catch (error) {
    if (error instanceof GeminiParseError) {
      return jsonError(error.message, error.errorCode, error.statusCode);
    }
    if (error instanceof Error) {
      return jsonError(error.message, "PARSE_FAILED", 400);
    }
    return handleRouteError(error, "Gagal membaca file jadwal.");
  }
}
