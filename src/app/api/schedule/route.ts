import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  withNoStore,
} from "@/lib/api-helpers";
import { computeShiftCounts, SaveScheduleRequestSchema } from "@/lib/schedule-schema";
import {
  getScheduleMonth,
  getScheduleProfile,
  listSavedScheduleMonths,
  saveScheduleMonth,
} from "@/lib/schedule-store";
import { getScheduleAccessState, hasScheduleAccess } from "@/lib/security";
import { getTodayWibDate } from "@/lib/timezone";

export const dynamic = "force-dynamic";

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

    const [{ record, exists }, savedMonths, profile] = await Promise.all([
      getScheduleMonth(month),
      listSavedScheduleMonths(),
      getScheduleProfile(),
    ]);

    return withNoStore(
      jsonOk("Data jadwal dinas berhasil dimuat.", {
        month,
        exists,
        record,
        counts: computeShiftCounts(record.days),
        savedMonths,
        profile,
      }),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal memuat data jadwal dinas.");
  }
}

export async function PUT(request: Request) {
  try {
    const access = await getScheduleAccessState();
    if (!access.hasAccess) {
      return jsonError(
        "Akses tidak diizinkan. Silakan buka lewat tautan jadwal yang dibagikan.",
        "UNAUTHORIZED",
        401,
      );
    }

    const parsed = await parseJsonBody(request, SaveScheduleRequestSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const result = await saveScheduleMonth({
      input: parsed.data,
      updatedBy: access.role === "admin" ? "admin" : "partner",
    });

    const savedMonths = await listSavedScheduleMonths();

    return withNoStore(
      jsonOk(
        parsed.data.syncHolidays
          ? `Jadwal berhasil disimpan (${result.syncedCount} hari libur disinkronkan ke pengingat absen).`
          : "Jadwal berhasil disimpan.",
        {
          month: result.record.month,
          record: result.record,
          counts: computeShiftCounts(result.record.days),
          syncedCount: result.syncedCount,
          removedCount: result.removedCount,
          savedMonths,
        },
      ),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menyimpan jadwal dinas.");
  }
}
