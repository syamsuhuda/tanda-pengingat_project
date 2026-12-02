import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  withNoStore,
} from "@/lib/api-helpers";
import { computeShiftCounts, SaveScheduleRequestSchema } from "@/lib/schedule-schema";
import {
  deleteScheduleMonth,
  getScheduleMonth,
  getScheduleProfile,
  listSavedScheduleMonths,
  saveScheduleMonth,
} from "@/lib/schedule-store";
import { getScheduleAccessState, hasScheduleAccess } from "@/lib/security";
import { getPartnerBotEnabled } from "@/lib/store";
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

    const [{ record, exists }, savedMonths, profile, partnerBotEnabled] = await Promise.all([
      getScheduleMonth(month),
      listSavedScheduleMonths(),
      getScheduleProfile(),
      getPartnerBotEnabled(),
    ]);

    return withNoStore(
      jsonOk("Data jadwal dinas berhasil dimuat.", {
        month,
        exists,
        record,
        counts: computeShiftCounts(record.days),
        savedMonths,
        profile,
        partnerBotEnabled,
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

    if (result.conflict) {
      return withNoStore(
        jsonError(
          "Jadwal baru saja diperbarui di perangkat lain. Pilih muat versi terbaru atau timpa.",
          "SCHEDULE_CONFLICT",
          409,
          {
            month: result.serverRecord.month,
            record: result.serverRecord,
            counts: computeShiftCounts(result.serverRecord.days),
          },
        ),
      );
    }

    const savedMonths = await listSavedScheduleMonths();

    return withNoStore(
      jsonOk("Jadwal berhasil disimpan.", {
        month: result.record.month,
        record: result.record,
        counts: computeShiftCounts(result.record.days),
        savedMonths,
      }),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menyimpan jadwal dinas.");
  }
}

export async function DELETE(request: Request) {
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
    const month = url.searchParams.get("month")?.trim() ?? "";
    if (!YYYY_MM_REGEX.test(month)) {
      return jsonError("Parameter bulan tidak valid (harus YYYY-MM).", "VALIDATION_ERROR", 400);
    }

    const deleted = await deleteScheduleMonth(month);
    return withNoStore(
      jsonOk("Jadwal bulan ini berhasil dihapus.", {
        deletedMonth: deleted.deletedMonth,
        savedMonths: deleted.savedMonths,
      }),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menghapus jadwal dinas.");
  }
}
