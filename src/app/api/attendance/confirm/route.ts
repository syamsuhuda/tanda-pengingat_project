import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import { parseConfirmationChannel, verifyAttendanceToken } from "@/lib/security";
import { appendActivityLog, setAttendanceConfirmed } from "@/lib/store";
import {
  formatWibDateIndonesian,
  getTodayWibDate,
  isWithinAttendanceConfirmWindow,
} from "@/lib/timezone";
import { confirmAttendanceSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await parseJsonBody(request, confirmAttendanceSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const payload = parsed.data;

    if ("manual" in payload) {
      const authFailure = await requireAuthenticatedSession();
      if (authFailure) {
        return authFailure;
      }

      const targetDate = payload.date ?? getTodayWibDate();
      if (!isWithinAttendanceConfirmWindow(targetDate)) {
        return jsonError(
          "Tanggal konfirmasi harus berada pada hari ini atau kemarin (WIB).",
          "DATE_OUT_OF_WINDOW",
          400,
        );
      }

      const { record, alreadyConfirmed } = await setAttendanceConfirmed(
        targetDate,
        "dashboard_manual",
      );

      if (!alreadyConfirmed) {
        await appendActivityLog({
          type: "attendance_confirmed",
          summary: `Absen ${targetDate} dikonfirmasi manual melalui dashboard.`,
          result: "success",
        });
      }

      return withNoStore(
        jsonOk(
          alreadyConfirmed
            ? `Absen untuk ${formatWibDateIndonesian(targetDate)} sudah tercatat sebelumnya.`
            : `Absen untuk ${formatWibDateIndonesian(targetDate)} berhasil dikonfirmasi.`,
          {
            dateWib: targetDate,
            alreadyConfirmed,
            record,
          },
        ),
      );
    }

    const { date, token, via } = payload;

    if (!isWithinAttendanceConfirmWindow(date)) {
      return jsonError(
        "Link konfirmasi ini udah nggak berlaku (hanya berlaku untuk hari ini atau kemarin).",
        "DATE_OUT_OF_WINDOW",
        400,
      );
    }

    if (!verifyAttendanceToken(date, token)) {
      return jsonError(
        "Link konfirmasi ini udah nggak berlaku. Coba buka link dari pesan pengingat terbaru ya.",
        "INVALID_TOKEN",
        403,
      );
    }

    const sourceChannel = parseConfirmationChannel(via);
    const { record, alreadyConfirmed } = await setAttendanceConfirmed(date, sourceChannel);

    if (!alreadyConfirmed) {
      const sourceText =
        sourceChannel === "whatsapp"
          ? "melalui WhatsApp."
          : sourceChannel === "email"
            ? "melalui Email."
            : "lewat link.";
      await appendActivityLog({
        type: "attendance_confirmed",
        summary: `Absen ${date} dikonfirmasi ${sourceText}`,
        result: "success",
      });
    }

    return withNoStore(
      jsonOk(
        alreadyConfirmed
          ? `Absen untuk ${formatWibDateIndonesian(date)} sudah tercatat sebelumnya.`
          : `Terima kasih! Absen untuk ${formatWibDateIndonesian(date)} berhasil dikonfirmasi.`,
        {
          dateWib: date,
          alreadyConfirmed,
          record,
        },
      ),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menyimpan konfirmasi absen.");
  }
}
