import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  requireAuthenticatedSession,
} from "@/lib/api-helpers";
import {
  addOffDays,
  getActiveOverrideDates,
  getActiveSchedule,
  getUpcomingOffDays,
  getWeeklyOffDays,
  removeOffDay,
  setActiveOverrideDate,
  setWeeklyOffDays,
} from "@/lib/store";
import {
  findNextActiveDayWib,
  formatWeeklyOffDaysSummary,
  getTodayWibDate,
  isValidYmdDate,
  resolveDateOffStatus,
  shiftYmdDate,
} from "@/lib/timezone";
import {
  activeOverrideDateSchema,
  addOffDaysSchema,
  weeklyOffDaysSchema,
} from "@/lib/validators";

export const dynamic = "force-dynamic";

async function buildOffDayResponseState(todayWib: string) {
  const tomorrowWib = shiftYmdDate(todayWib, 1);
  const [upcomingOffDays, weeklyOffDays, activeOverrideDates, schedule] = await Promise.all([
    getUpcomingOffDays(todayWib),
    getWeeklyOffDays(),
    getActiveOverrideDates(todayWib),
    getActiveSchedule(),
  ]);

  const todayOffDay = resolveDateOffStatus({
    dateWib: todayWib,
    weeklyOffDays,
    offDayEntries: upcomingOffDays,
    activeOverrideDates,
  });

  const tomorrowOffDay = resolveDateOffStatus({
    dateWib: tomorrowWib,
    weeklyOffDays,
    offDayEntries: upcomingOffDays,
    activeOverrideDates,
  });

  const firstActiveStageTime =
    (schedule.morning.enabled && schedule.morning.time) ||
    (schedule.afternoon.enabled && schedule.afternoon.time) ||
    (schedule.urgent.enabled && schedule.urgent.time) ||
    null;

  const nextActiveInfo = findNextActiveDayWib({
    fromDateWib: todayWib,
    weeklyOffDays,
    offDayEntries: upcomingOffDays,
    activeOverrideDates,
    firstActiveStageTime,
  });

  return {
    upcomingOffDays,
    weeklyOffDays,
    activeOverrideDates,
    todayOffDay,
    tomorrowOffDay,
    nextActiveInfo,
  };
}

export async function POST(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const parsed = await parseJsonBody(request, addOffDaysSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const todayWib = getTodayWibDate();
    const pastDate = parsed.data.dates.find((date) => date < todayWib);
    if (pastDate) {
      return jsonError(
        `Tanggal libur (${pastDate}) tidak boleh lebih awal dari hari ini (${todayWib} WIB).`,
        "PAST_DATE_NOT_ALLOWED",
        400,
      );
    }

    const uniqueDates = Array.from(new Set(parsed.data.dates));
    const added = await addOffDays(
      uniqueDates.map((date) => ({
        date,
        ...(parsed.data.note ? { note: parsed.data.note } : {}),
      })),
    );

    const state = await buildOffDayResponseState(todayWib);

    return jsonOk(
      added.length === 1
        ? `Tanggal libur ${added[0]?.date} berhasil ditambahkan.`
        : `${added.length} tanggal libur berhasil ditambahkan.`,
      {
        added,
        ...state,
      },
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menambahkan tanggal libur.");
  }
}

export async function PUT(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const parsed = await parseJsonBody(request, weeklyOffDaysSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const savedDays = await setWeeklyOffDays(parsed.data.weeklyOffDays);
    const todayWib = getTodayWibDate();
    const state = await buildOffDayResponseState(todayWib);
    const summary = formatWeeklyOffDaysSummary(savedDays);

    const message = summary.isNone
      ? "Libur rutin mingguan dinonaktifkan (bot aktif setiap hari)."
      : summary.isAllOff
        ? "Semua hari (Senin–Minggu) diset sebagai libur rutin."
        : `Libur rutin disimpan: ${summary.offDaysText} (bot aktif: ${summary.activeDaysText}).`;

    return jsonOk(message, state);
  } catch (error) {
    return handleRouteError(error, "Gagal menyimpan jadwal libur rutin mingguan.");
  }
}

export async function PATCH(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const parsed = await parseJsonBody(request, activeOverrideDateSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const todayWib = getTodayWibDate();
    if (parsed.data.date < todayWib) {
      return jsonError(
        `Tanggal (${parsed.data.date}) tidak boleh lebih awal dari hari ini (${todayWib} WIB).`,
        "PAST_DATE_NOT_ALLOWED",
        400,
      );
    }

    await setActiveOverrideDate(parsed.data.date, parsed.data.activeOverride);
    const state = await buildOffDayResponseState(todayWib);

    return jsonOk(
      parsed.data.activeOverride
        ? `Pengingat diaktifkan khusus untuk ${parsed.data.date} (libur rutin mingguan tidak berubah).`
        : `Override aktif ${parsed.data.date} dibatalkan; kembali mengikuti libur rutin.`,
      state,
    );
  } catch (error) {
    return handleRouteError(error, "Gagal memperbarui status aktif khusus.");
  }
}

export async function DELETE(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const dateParam = new URL(request.url).searchParams.get("date")?.trim() ?? "";
    if (!isValidYmdDate(dateParam)) {
      return jsonError(
        "Parameter query ?date=YYYY-MM-DD wajib diisi dengan format tanggal valid.",
        "INVALID_DATE",
        400,
      );
    }

    const removed = await removeOffDay(dateParam);
    const todayWib = getTodayWibDate();
    const state = await buildOffDayResponseState(todayWib);

    return jsonOk(
      removed
        ? `Tanggal libur ${dateParam} berhasil dibatalkan.`
        : `Tanggal ${dateParam} tidak ada dalam daftar libur khusus.`,
      {
        removedDate: dateParam,
        removed,
        ...state,
      },
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menghapus tanggal libur.");
  }
}
