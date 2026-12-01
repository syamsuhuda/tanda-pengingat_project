import { NextResponse } from "next/server";
import {
  handleRouteError,
  jsonError,
  parseJsonBody,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import {
  appendActivityLog,
  getMonthlyAttendanceHistory,
  setManualHistoryAttendance,
} from "@/lib/store";
import { formatWibDateIndonesian, getTodayWibDate } from "@/lib/timezone";
import { monthlyAttendanceActionSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

function isValidMonthParam(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(raw);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

export async function GET(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return withNoStore(authFailure);
    }

    const url = new URL(request.url);
    const rawMonth = url.searchParams.get("month")?.trim() ?? "";
    const todayWib = getTodayWibDate();
    const targetMonth = rawMonth || todayWib.slice(0, 7);

    if (!isValidMonthParam(targetMonth)) {
      return withNoStore(
        jsonError(
          "Parameter month tidak valid. Gunakan format YYYY-MM.",
          "INVALID_MONTH",
          400,
        ),
      );
    }

    const history = await getMonthlyAttendanceHistory(targetMonth);
    return withNoStore(
      NextResponse.json({
        ok: true,
        ...history,
      }),
    );
  } catch (error) {
    return withNoStore(handleRouteError(error, "Gagal memuat riwayat absen bulanan."));
  }
}

export async function POST(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return withNoStore(authFailure);
    }

    const parsed = await parseJsonBody(request, monthlyAttendanceActionSchema);
    if (!parsed.success) {
      return withNoStore(parsed.response);
    }

    const { dateWib, action } = parsed.data;
    const todayWib = getTodayWibDate();

    if (dateWib > todayWib) {
      return withNoStore(
        jsonError(
          "Tidak bisa mengubah status absen untuk tanggal di masa depan.",
          "FUTURE_DATE_NOT_ALLOWED",
          400,
        ),
      );
    }

    await setManualHistoryAttendance(dateWib, action);

    const dateLabel = formatWibDateIndonesian(dateWib);
    if (action === "mark_attended") {
      await appendActivityLog({
        type: "attendance_confirmed",
        summary: `Absen ${dateWib} (${dateLabel}) ditandai sudah absen manual melalui kalender riwayat.`,
        result: "success",
      });
    } else {
      await appendActivityLog({
        type: "attendance_reset",
        summary:
          dateWib === todayWib
            ? `Status absen hari ini (${dateWib}) dibatalkan melalui kalender riwayat.`
            : `Absen ${dateWib} (${dateLabel}) ditandai tidak absen melalui kalender riwayat.`,
        result: "success",
      });
    }

    const history = await getMonthlyAttendanceHistory(dateWib.slice(0, 7));

    return withNoStore(
      NextResponse.json({
        ok: true,
        message:
          action === "mark_attended"
            ? `Tanggal ${dateLabel} ditandai sudah absen.`
            : dateWib === todayWib
              ? `Status absen hari ini (${dateLabel}) dibatalkan.`
              : `Tanggal ${dateLabel} ditandai tidak absen.`,
        ...history,
      }),
    );
  } catch (error) {
    return withNoStore(handleRouteError(error, "Gagal memperbarui riwayat absen."));
  }
}
