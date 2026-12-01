import { NextResponse } from "next/server";
import { handleRouteError, jsonError, withNoStore } from "@/lib/api-helpers";
import { generateDutyScheduleIcs } from "@/lib/ics";
import { getScheduleMonth, getScheduleProfile } from "@/lib/schedule-store";
import { hasScheduleAccess } from "@/lib/security";
import { getTodayWibDate } from "@/lib/timezone";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const YYYY_MM_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(request: Request) {
  try {
    const allowed = await hasScheduleAccess(request);
    if (!allowed) {
      return jsonError(
        "Akses tidak diizinkan. Silakan buka lewat tautan jadwal yang dibagikan.",
        "UNAUTHORIZED",
        401,
      );
    }

    const url = new URL(request.url);
    const requestedMonth = url.searchParams.get("month")?.trim();
    const month =
      requestedMonth && YYYY_MM_REGEX.test(requestedMonth)
        ? requestedMonth
        : getTodayWibDate().slice(0, 7);
    const includeOff = url.searchParams.get("includeOff") === "1";

    const [{ record }, profile] = await Promise.all([
      getScheduleMonth(month),
      getScheduleProfile(),
    ]);

    const hasAnyEvent = record.days.some((d) =>
      includeOff ? Boolean(d.shift) : Boolean(d.shift && d.shift !== "L" && d.shift !== "C"),
    );

    if (!hasAnyEvent) {
      return jsonError(
        "Belum ada jadwal shift pada bulan ini untuk diekspor ke kalender.",
        "NO_EVENTS",
        400,
      );
    }

    const icsContent = generateDutyScheduleIcs({
      month,
      days: record.days,
      shiftTimes: profile.shiftTimes,
      unitName: profile.unitName,
      ownerName: profile.fullName,
      includeOff,
    });

    const response = new NextResponse(icsContent, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="jadwal-dinas-${month}.ics"`,
      },
    });
    return withNoStore(response);
  } catch (error) {
    return handleRouteError(error, "Gagal membuat file kalender .ics.");
  }
}
