"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  XCircle,
} from "lucide-react";
import { formatWibDateIndonesian } from "@/lib/timezone";
import type {
  AttendanceCalendarDayStatus,
  MonthlyAttendanceDayItem,
  MonthlyAttendanceHistoryData,
} from "@/lib/types";

interface AttendanceCalendarCardProps {
  todayWib: string;
  recipientName: string;
  syncVersion: string;
  onHistoryChanged: () => Promise<void>;
}

const WEEKDAY_HEADERS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"] as const;

const INDONESIAN_MONTH_NAMES = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

function formatMonthLabel(monthYyyyMm: string): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1;
  const monthName = INDONESIAN_MONTH_NAMES[monthIdx] ?? mStr;
  return `${monthName} ${year}`;
}

function shiftMonth(monthYyyyMm: string, delta: number): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const date = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function getPreviousMonthLastDays(monthYyyyMm: string, count: number): number[] {
  if (count <= 0) return [];
  const [yStr, mStr] = monthYyyyMm.split("-");
  const lastDayPrev = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 0)).getUTCDate();
  const res: number[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    res.push(lastDayPrev - i);
  }
  return res;
}

function pickDefaultSelectedDate(
  data: MonthlyAttendanceHistoryData,
): string {
  const todayItem = data.days.find((d) => d.dateWib === data.todayWib);
  if (todayItem) return todayItem.dateWib;

  const latestMissed = [...data.days].reverse().find((d) => d.status === "missed");
  if (latestMissed) return latestMissed.dateWib;

  const latestActive = [...data.days]
    .reverse()
    .find((d) => d.status !== "future" && d.status !== "before_tracking");
  if (latestActive) return latestActive.dateWib;

  return data.days[0]?.dateWib ?? data.todayWib;
}

const STATUS_BADGE_META: Record<
  AttendanceCalendarDayStatus,
  { label: string; className: string }
> = {
  attended: {
    label: "Sudah Absen",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]",
  },
  missed: {
    label: "Tidak Absen",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]",
  },
  today_pending: {
    label: "Menunggu Hari Ini",
    className:
      "border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]",
  },
  holiday: {
    label: "Hari Libur",
    className:
      "border-[var(--border-ink)] bg-[var(--hero-tint)] text-[var(--hero-dark)]",
  },
  future: {
    label: "Belum Berlangsung",
    className:
      "border-[var(--border-dashed)] bg-[var(--surface-white)] text-[var(--ink-secondary)]",
  },
  before_tracking: {
    label: "Sebelum Pencatatan",
    className:
      "border-[var(--border-dashed)] bg-[var(--surface-white)] text-[var(--ink-secondary)]",
  },
};

export function AttendanceCalendarCard({
  todayWib,
  recipientName,
  syncVersion,
  onHistoryChanged,
}: AttendanceCalendarCardProps) {
  const currentMonthWib = todayWib.slice(0, 7);
  const [activeMonth, setActiveMonth] = useState<string>(currentMonthWib);
  const [historyData, setHistoryData] = useState<MonthlyAttendanceHistoryData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(todayWib);
  const [mutatingDate, setMutatingDate] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const fetchMonthHistory = useCallback(
    async (monthToLoad: string, preserveSelection: boolean) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const response = await fetch(
          `/api/attendance/history?month=${encodeURIComponent(monthToLoad)}`,
          { cache: "no-store" },
        );
        const body = (await response.json()) as {
          ok: boolean;
          message?: string;
        } & Partial<MonthlyAttendanceHistoryData>;

        if (!response.ok || !body.ok || !body.days || !body.summary) {
          setErrorMsg(body.message ?? "Gagal memuat riwayat absen bulanan.");
          return;
        }

        const loaded: MonthlyAttendanceHistoryData = {
          month: body.month ?? monthToLoad,
          todayWib: body.todayWib ?? todayWib,
          trackingStartDate: body.trackingStartDate ?? todayWib,
          summary: body.summary,
          days: body.days,
        };
        setHistoryData(loaded);

        if (!preserveSelection || !loaded.days.some((d) => d.dateWib === selectedDate)) {
          setSelectedDate(pickDefaultSelectedDate(loaded));
        }
      } catch {
        setErrorMsg("Koneksi gagal saat memuat riwayat absen.");
      } finally {
        setLoading(false);
      }
    },
    [selectedDate, todayWib],
  );

  useEffect(() => {
    void fetchMonthHistory(activeMonth, true);
  }, [activeMonth, syncVersion, fetchMonthHistory]);

  function handleSelectMonth(nextMonth: string) {
    if (nextMonth > currentMonthWib) return;
    setActionError(null);
    setActiveMonth(nextMonth);
  }

  async function handleManualCorrection(
    dateWib: string,
    action: "mark_attended" | "mark_missed",
  ) {
    setMutatingDate(dateWib);
    setActionError(null);
    try {
      const response = await fetch("/api/attendance/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dateWib, action }),
      });
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
      } & Partial<MonthlyAttendanceHistoryData>;

      if (!response.ok || !body.ok || !body.days || !body.summary) {
        setActionError(body.message ?? "Gagal memperbarui status tanggal.");
        return;
      }

      setHistoryData({
        month: body.month ?? activeMonth,
        todayWib: body.todayWib ?? todayWib,
        trackingStartDate: body.trackingStartDate ?? todayWib,
        summary: body.summary,
        days: body.days,
      });

      await onHistoryChanged();
    } catch {
      setActionError("Koneksi gagal saat menyimpan perubahan status.");
    } finally {
      setMutatingDate(null);
    }
  }

  const leadingPlaceholders = useMemo(() => {
    const firstDow = historyData?.days[0]?.dayOfWeek ?? 1;
    return getPreviousMonthLastDays(activeMonth, firstDow - 1);
  }, [historyData, activeMonth]);

  const trailingPlaceholders = useMemo(() => {
    const totalRendered = leadingPlaceholders.length + (historyData?.days.length ?? 0);
    const remaining = Math.max(0, 42 - totalRendered);
    return Array.from({ length: remaining }, (_, idx) => idx + 1);
  }, [leadingPlaceholders.length, historyData?.days.length]);

  const selectedDayItem: MonthlyAttendanceDayItem | null = useMemo(() => {
    if (!historyData) return null;
    return (
      historyData.days.find((d) => d.dateWib === selectedDate) ??
      historyData.days[0] ??
      null
    );
  }, [historyData, selectedDate]);

  const summary = historyData?.summary ?? {
    attended: 0,
    missed: 0,
    holiday: 0,
    pending: 0,
    activeDays: 0,
    ratePercent: null,
  };

  const canGoNext = activeMonth < currentMonthWib;
  const isCurrentMonth = activeMonth === currentMonthWib;

  return (
    <section
      aria-labelledby="attendance-calendar-heading"
      className="stationery-card overflow-hidden"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-stretch">
        {/* PANEL KIRI: Kalender 1 Bulan */}
        <div className="flex min-w-0 flex-col justify-between p-4 sm:p-6 lg:col-span-7">
          <div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
                    <CalendarDays className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </span>
                  <h2
                    id="attendance-calendar-heading"
                    className="font-display whitespace-nowrap text-lg font-extrabold text-[var(--ink-primary)]"
                  >
                    Riwayat Absen
                  </h2>
                </div>
                <p className="mt-1 truncate text-xs font-medium text-[var(--ink-secondary)]">
                  Rekap harian {recipientName} (WIB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:shrink-0">
                <div className="inline-flex items-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-0.5">
                  <button
                    type="button"
                    aria-label="Bulan sebelumnya"
                    onClick={() => handleSelectMonth(shiftMonth(activeMonth, -1))}
                    className="tactile-squish inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)]"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                  <span className="font-mono-num min-w-[106px] px-1.5 text-center text-xs font-extrabold text-[var(--ink-primary)] sm:min-w-[120px] sm:px-2">
                    {formatMonthLabel(activeMonth)}
                  </span>
                  <button
                    type="button"
                    aria-label="Bulan berikutnya"
                    disabled={!canGoNext}
                    onClick={() => handleSelectMonth(shiftMonth(activeMonth, 1))}
                    className="tactile-squish inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)] disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isCurrentMonth}
                  onClick={() => handleSelectMonth(currentMonthWib)}
                  className="btn-secondary inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold disabled:opacity-45"
                >
                  Bulan Ini
                </button>
              </div>
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] px-3.5 py-3 text-xs font-semibold text-[var(--pastel-red-fg)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            ) : (
              <div className="mt-4">
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-extrabold text-[var(--ink-secondary)] sm:gap-2">
                  {WEEKDAY_HEADERS.map((label) => (
                    <div key={label} className="py-1">
                      {label}
                    </div>
                  ))}
                </div>

                {loading && !historyData ? (
                  <div className="mt-1.5 grid grid-cols-7 gap-1.5 sm:gap-2">
                    {Array.from({ length: 42 }, (_, idx) => (
                      <div
                        key={idx}
                        className="h-11 animate-pulse rounded-xl border-2 border-[var(--border-dashed)] bg-[var(--hero-tint)]"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="mt-1.5 grid grid-cols-7 gap-1.5 sm:gap-2">
                    {leadingPlaceholders.map((prevDay, idx) => (
                      <div
                        key={`prev-${idx}`}
                        aria-hidden="true"
                        className="font-mono-num flex h-11 items-center justify-center rounded-xl text-xs font-semibold text-[var(--ink-secondary)]/35"
                      >
                        {prevDay}
                      </div>
                    ))}

                    {(historyData?.days ?? []).map((item) => {
                      const isSelected = selectedDayItem?.dateWib === item.dateWib;

                      const cellStyle =
                        item.status === "attended"
                          ? "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)] hover:opacity-90"
                          : item.status === "missed"
                            ? "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] hover:opacity-90"
                            : item.status === "today_pending"
                              ? "border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)] hover:opacity-90"
                              : item.status === "holiday"
                                ? "border-[var(--border-dashed)] bg-[var(--hero-tint)] text-[var(--hero-dark)] hover:border-[var(--border-ink)]"
                                : "border-[var(--border-dashed)]/70 bg-[var(--bg-canvas)] text-[var(--ink-secondary)] opacity-65 hover:opacity-100";

                      const dotColor =
                        item.status === "attended"
                          ? "bg-[var(--pastel-green-fg)]"
                          : item.status === "missed"
                            ? "bg-[var(--pastel-red-fg)]"
                            : item.status === "today_pending"
                              ? "bg-[var(--hero-dark)]"
                              : item.status === "holiday"
                                ? "bg-[var(--hero)]"
                                : item.holidayLabel
                                  ? "bg-[var(--ink-secondary)]"
                                  : "";

                      return (
                        <button
                          key={item.dateWib}
                          type="button"
                          onClick={() => {
                            setSelectedDate(item.dateWib);
                            setActionError(null);
                          }}
                          aria-label={`${formatWibDateIndonesian(item.dateWib)} - ${STATUS_BADGE_META[item.status].label}`}
                          aria-pressed={isSelected}
                          className={`tactile-squish font-mono-num relative flex h-11 flex-col items-center justify-center rounded-xl border-2 text-xs font-extrabold sm:text-sm ${cellStyle} ${
                            isSelected
                              ? "ring-2 ring-[var(--hero)] ring-offset-2 ring-offset-[var(--surface-white)]"
                              : ""
                          }`}
                        >
                          <span className="leading-none">{item.day}</span>
                          {dotColor ? (
                            <span
                              aria-hidden="true"
                              className={`mt-1 h-1.5 w-1.5 rounded-full ${dotColor}`}
                            />
                          ) : (
                            <span aria-hidden="true" className="mt-1 h-1.5 w-1.5" />
                          )}
                        </button>
                      );
                    })}

                    {trailingPlaceholders.map((nextDay, idx) => (
                      <div
                        key={`next-${idx}`}
                        aria-hidden="true"
                        className="font-mono-num flex h-11 items-center justify-center rounded-xl text-xs font-semibold text-[var(--ink-secondary)]/35"
                      >
                        {nextDay}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t-2 border-[var(--border-ink)] pt-3.5 text-xs font-semibold text-[var(--ink-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--border-ink)] bg-[var(--pastel-green-bg)]" aria-hidden="true" />
              <span>Sudah absen</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--border-ink)] bg-[var(--pastel-red-bg)]" aria-hidden="true" />
              <span>Tidak absen</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full border border-[var(--border-ink)] bg-[var(--hero-soft)]" aria-hidden="true" />
              <span>Hari ini / Libur</span>
            </span>
          </div>
        </div>

        {/* PANEL KANAN: 3 Counter Bulanan & Detail Tanggal Terpilih */}
        <div className="flex min-w-0 flex-col justify-between gap-4 border-t-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-4 sm:p-6 lg:col-span-5 lg:border-t-0 lg:border-l-2">
          <div className="space-y-3.5">
            <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
              <div className="min-w-0 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] p-2.5 sm:p-3">
                <p className="truncate text-[11px] font-bold leading-tight text-[var(--pastel-green-fg)]">
                  Sudah Absen
                </p>
                <p className="font-mono-num mt-1 text-2xl font-extrabold text-[var(--pastel-green-fg)]">
                  {summary.attended}
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] p-2.5 sm:p-3">
                <p className="truncate text-[11px] font-bold leading-tight text-[var(--pastel-red-fg)]">
                  Tidak Absen
                </p>
                <p className="font-mono-num mt-1 text-2xl font-extrabold text-[var(--pastel-red-fg)]">
                  {summary.missed}
                </p>
              </div>

              <div className="min-w-0 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] p-2.5 sm:p-3">
                <p className="truncate text-[11px] font-bold leading-tight text-[var(--hero-dark)]">
                  Libur
                </p>
                <p className="font-mono-num mt-1 text-2xl font-extrabold text-[var(--hero-dark)]">
                  {summary.holiday}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-[var(--ink-primary)]">Tingkat Kehadiran</span>
                <span className="font-mono-num font-extrabold text-[var(--hero-dark)]">
                  {summary.ratePercent !== null ? `${summary.ratePercent}%` : "-"}
                </span>
              </div>
              <div className="mt-2 h-3 w-full overflow-hidden rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)]">
                <div
                  className="h-full rounded-full bg-[var(--hero)] transition-all duration-300"
                  style={{ width: `${summary.ratePercent ?? 0}%` }}
                />
              </div>
              <p className="mt-2 text-xs font-medium text-[var(--ink-secondary)]">
                {summary.activeDays > 0
                  ? `${summary.attended} dari ${summary.activeDays} hari aktif bulan ini`
                  : "Belum ada hari aktif yang selesai bulan ini."}
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-4 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] p-4">
            {selectedDayItem ? (
              <>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-[var(--ink-secondary)]">
                      Detail Tanggal
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full border-2 px-2.5 py-0.5 text-[11px] font-extrabold ${
                        STATUS_BADGE_META[selectedDayItem.status].className
                      }`}
                    >
                      {STATUS_BADGE_META[selectedDayItem.status].label}
                    </span>
                  </div>

                  <p className="font-display text-base font-extrabold text-[var(--ink-primary)]">
                    {formatWibDateIndonesian(selectedDayItem.dateWib)}
                  </p>

                  <p className="text-xs font-medium leading-relaxed text-[var(--ink-secondary)]">
                    {selectedDayItem.status === "attended"
                      ? selectedDayItem.confirmedAtWib
                        ? `Udah dikonfirmasi jam ${selectedDayItem.confirmedAtWib} ${
                            selectedDayItem.source === "whatsapp"
                              ? "lewat WhatsApp."
                              : selectedDayItem.source === "email"
                                ? "lewat Email."
                                : selectedDayItem.source === "manual"
                                  ? "lewat dashboard."
                                  : "lewat link konfirmasi."
                          }`
                        : "Udah tercatat absen di tanggal ini."
                      : selectedDayItem.status === "missed"
                        ? "Belum ada catatan absen di tanggal ini."
                        : selectedDayItem.status === "holiday"
                          ? selectedDayItem.holidayLabel
                            ? `Termasuk ${selectedDayItem.holidayLabel.toLowerCase()}.`
                            : "Termasuk jadwal hari libur."
                          : selectedDayItem.status === "today_pending"
                            ? "Hari ini lagi jalan dan nunggu konfirmasi absen."
                            : selectedDayItem.status === "future"
                              ? selectedDayItem.holidayLabel
                                ? `Tanggal belum datang (${selectedDayItem.holidayLabel.toLowerCase()}).`
                                : "Tanggal ini belum datang."
                              : "Tanggal ini sebelum pencatatan riwayat dimulai."}
                  </p>
                </div>

                {actionError ? (
                  <p role="alert" className="text-xs font-bold text-[var(--pastel-red-fg)]">
                    {actionError}
                  </p>
                ) : null}

                {selectedDayItem.dateWib <= (historyData?.todayWib ?? todayWib) ? (
                  selectedDayItem.status === "attended" ? (
                    <button
                      type="button"
                      disabled={mutatingDate !== null}
                      onClick={() =>
                        void handleManualCorrection(selectedDayItem.dateWib, "mark_missed")
                      }
                      className="btn-danger-pill inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-55"
                    >
                      {mutatingDate === selectedDayItem.dateWib ? (
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <XCircle className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>
                        {mutatingDate === selectedDayItem.dateWib
                          ? "Menyimpan..."
                          : selectedDayItem.dateWib === (historyData?.todayWib ?? todayWib)
                            ? "Batalkan Status Absen"
                            : "Tandai Tidak Absen"}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={mutatingDate !== null}
                      onClick={() =>
                        void handleManualCorrection(selectedDayItem.dateWib, "mark_attended")
                      }
                      className="btn-success-pill inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-55"
                    >
                      {mutatingDate === selectedDayItem.dateWib ? (
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      )}
                      <span>
                        {mutatingDate === selectedDayItem.dateWib
                          ? "Menyimpan..."
                          : "Tandai Sudah Absen"}
                      </span>
                    </button>
                  )
                ) : (
                  <div className="stationery-dashed-box px-3 py-2.5 text-center text-xs font-medium text-[var(--ink-secondary)]">
                    Koreksi status baru bisa dipakai pas tanggalnya tiba.
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs font-medium text-[var(--ink-secondary)]">
                Lagi muat detail tanggal...
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
