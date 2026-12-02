import { handleRouteError, jsonError, jsonOk, withNoStore } from "@/lib/api-helpers";
import { formatMonthIndonesian } from "@/lib/schedule-store";
import { hasScheduleAccess } from "@/lib/security";
import { appendActivityLog, getActiveRecipient } from "@/lib/store";
import {
  isValidIndonesianPhone,
  normalizeIndonesianPhone,
  sendWhatsAppImage,
} from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 30;

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB aman di bawah limit 4.5 MB Vercel
const YYYY_MM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

function maskPhoneNumber(normalizedPhone: string): string {
  if (normalizedPhone.length <= 6) return normalizedPhone;
  return `${normalizedPhone.slice(0, 4)}••••${normalizedPhone.slice(-3)}`;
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
    const rawImage = formData.get("image");
    if (!(rawImage instanceof File) || rawImage.size <= 0) {
      return jsonError("File gambar jadwal wajib disertakan.", "NO_IMAGE", 400);
    }

    const mime = rawImage.type.toLowerCase();
    if (!ALLOWED_IMAGE_TYPES.has(mime)) {
      return jsonError(
        "Format gambar belum didukung. Gunakan PNG, JPG, atau WEBP.",
        "UNSUPPORTED_MEDIA_TYPE",
        400,
      );
    }

    if (rawImage.size > MAX_IMAGE_BYTES) {
      return jsonError(
        "Ukuran gambar melebihi batas 4 MB. Coba gunakan mode Landscape atau ulangi pengiriman.",
        "PAYLOAD_TOO_LARGE",
        413,
      );
    }

    const monthRaw = formData.get("month");
    const month =
      typeof monthRaw === "string" && YYYY_MM_REGEX.test(monthRaw.trim())
        ? monthRaw.trim()
        : undefined;

    const captionRaw = formData.get("caption");
    const monthLabel = month ? formatMonthIndonesian(month) : "";
    const defaultCaption = monthLabel ? `Jadwal Dinas ${monthLabel}` : "Jadwal Dinas";
    const caption =
      typeof captionRaw === "string" && captionRaw.trim().length > 0
        ? captionRaw.trim().slice(0, 1000)
        : defaultCaption;

    const toRaw = formData.get("to");
    let targetPhone = "";
    if (typeof toRaw === "string" && toRaw.trim().length > 0) {
      targetPhone = normalizeIndonesianPhone(toRaw.trim());
    } else {
      const recipient = await getActiveRecipient();
      targetPhone = recipient.whatsapp ? normalizeIndonesianPhone(recipient.whatsapp) : "";
    }

    if (!targetPhone || !isValidIndonesianPhone(targetPhone)) {
      return jsonError(
        "Nomor WhatsApp penerima belum diatur di Kontrol Absen.",
        "RECIPIENT_WA_NOT_CONFIGURED",
        400,
      );
    }

    const ext = mime === "image/jpeg" || mime === "image/jpg" ? "jpg" : mime === "image/webp" ? "webp" : "png";
    const filename = `jadwal-dinas-${month || "aktif"}.${ext}`;

    const sendResult = await sendWhatsAppImage({
      to: targetPhone,
      image: rawImage,
      filename,
      caption,
    });

    if (!sendResult.ok) {
      if (sendResult.unavailable) {
        return jsonError(
          "WhatsApp bot sedang tidak terhubung. Coba beberapa saat lagi ya.",
          "WA_GATEWAY_UNAVAILABLE",
          503,
        );
      }
      return jsonError(
        sendResult.error ?? "Gagal mengirim gambar jadwal ke WhatsApp.",
        "WA_SEND_FAILED",
        502,
      );
    }

    await appendActivityLog({
      type: "schedule_updated",
      summary: monthLabel
        ? `Gambar jadwal dinas ${monthLabel} dikirim ke WhatsApp.`
        : "Gambar jadwal dinas dikirim ke WhatsApp.",
      result: "success",
    });

    return withNoStore(
      jsonOk("Gambar jadwal berhasil dikirim ke WhatsApp!", {
        messageId: sendResult.messageId ?? null,
        sentTo: maskPhoneNumber(targetPhone),
      }),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal mengirim gambar jadwal ke WhatsApp.");
  }
}
