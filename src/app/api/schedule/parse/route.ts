import { handleRouteError, jsonError, jsonOk, withNoStore } from "@/lib/api-helpers";
import {
  crossValidateAndBuildDraft,
  GeminiParseError,
  parseExcelScheduleBuffer,
  parseScheduleImagesWithGemini,
} from "@/lib/schedule-parser";
import { computeShiftCounts } from "@/lib/schedule-schema";
import { getScheduleProfile } from "@/lib/schedule-store";
import { hasScheduleAccess } from "@/lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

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

    const images = await Promise.all(
      files.map(async (file) => {
        const arrayBuf = await file.arrayBuffer();
        const base64Data = Buffer.from(arrayBuf).toString("base64");
        return {
          mimeType: file.type === "image/jpg" ? "image/jpeg" : file.type,
          base64Data,
        };
      }),
    );

    const { results: parsedImages, usedLiteFallback } = await parseScheduleImagesWithGemini({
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

    return withNoStore(
      jsonOk("Foto jadwal berhasil dibaca. Silakan periksa kembali sebelum disimpan.", {
        sourceType: "image",
        draft,
        counts: computeShiftCounts(draft.days),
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
