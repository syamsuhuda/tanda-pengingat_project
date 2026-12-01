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
      "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  },
  missed: {
    label: "Tidak Absen",
    className:
      "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  },
  today_pending: {
    label: "Menunggu Hari Ini",
    className:
      "border-sky-500/45 bg-sky-500/15 text-sky-700 dark:text-sky-300",
  },
  holiday: {
    label: "Hari Libur",
    className:
      "border-slate-400/35 bg-slate-500/10 text-slate-700 dark:text-slate-300",
  },
  future: {
    label: "Belum Berlangsung",
    className:
      "border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)]",
  },
  before_tracking: {
    label: "Sebelum Pencatatan",
    className:
      "border-[var(--border-subtle)] bg-[var(--surface)] text-[var(--ink-muted)]",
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
      className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] shadow-xs"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:items-stretch">
        {/* PANEL KIRI: Kalender 1 Bulan */}
        <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-7">
          <div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <CalendarDays
                    className="h-4 w-4 shrink-0 text-[var(--accent)]"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  <h2
                    id="attendance-calendar-heading"
                    className="font-display whitespace-nowrap text-lg font-semibold text-[var(--ink)]"
                  >
                    Riwayat Absen
                  </h2>
                </div>
                <p className="mt-0.5 truncate text-xs text-[var(--ink-muted)]">
                  Rekap harian untuk {recipientName} (WIB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap sm:shrink-0">
                <div className="inline-flex items-center rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] p-0.5">
                  <button
                    type="button"
                    aria-label="Bulan sebelumnya"
                    onClick={() => handleSelectMonth(shiftMonth(activeMonth, -1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink)] transition-colors hover:bg-[var(--surface)]"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </button>
                  <span className="min-w-[122px] px-2 text-center text-xs font-bold tabular-nums text-[var(--ink)]">
                    {formatMonthLabel(activeMonth)}
                  </span>
                  <button
                    type="button"
                    aria-label="Bulan berikutnya"
                    disabled={!canGoNext}
                    onClick={() => handleSelectMonth(shiftMonth(activeMonth, 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink)] transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isCurrentMonth}
                  onClick={() => handleSelectMonth(currentMonthWib)}
                  className="inline-flex min-h-[36px] shrink-0 items-center justify-center whitespace-nowrap rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-2.5 text-[11px] font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-muted)] disabled:opacity-45"
                >
                  Bulan Ini
                </button>
              </div>
            </div>

            {errorMsg ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-3 text-xs text-[var(--danger-fg)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{errorMsg}</span>
              </div>
            ) : (
              <div className="mt-4">
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-[var(--ink-muted)] sm:gap-2">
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
                        className="h-10 animate-pulse rounded-xl bg-[var(--surface-elevated)] sm:h-11"
                      />
                    ))}
                  </div>
                ) : (
                  <div className="mt-1.5 grid grid-cols-7 gap-1.5 sm:gap-2">
                    {leadingPlaceholders.map((prevDay, idx) => (
                      <div
                        key={`prev-${idx}`}
                        aria-hidden="true"
                        className="flex h-10 items-center justify-center rounded-xl text-xs font-medium tabular-nums text-[var(--ink-muted)] opacity-25 sm:h-11"
                      >
                        {prevDay}
                      </div>
                    ))}

                    {(historyData?.days ?? []).map((item) => {
                      const isSelected = selectedDayItem?.dateWib === item.dateWib;

                      const cellStyle =
                        item.status === "attended"
                          ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/20 dark:border-emerald-500/40 dark:text-emerald-300"
                          : item.status === "missed"
                            ? "border-rose-500/45 bg-rose-500/15 text-rose-700 hover:bg-rose-500/20 dark:border-rose-500/45 dark:text-rose-300"
                            : item.status === "today_pending"
                              ? "border-sky-500/60 bg-sky-500/15 text-sky-700 hover:bg-sky-500/20 dark:border-sky-400/60 dark:text-sky-200"
                              : item.status === "holiday"
                                ? "border-slate-400/35 bg-slate-500/10 text-slate-600 hover:bg-slate-500/15 dark:border-slate-500/30 dark:text-slate-400"
                                : "border-[var(--border-subtle)]/70 bg-transparent text-[var(--ink-muted)] opacity-45 hover:opacity-75";

                      const dotColor =
                        item.status === "attended"
                          ? "bg-emerald-500"
                          : item.status === "missed"
                            ? "bg-rose-500"
                            : item.status === "today_pending"
                              ? "bg-sky-500"
                              : item.status === "holiday"
                                ? "bg-slate-400"
                                : item.holidayLabel
                                  ? "bg-slate-400/70"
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
                          className={`relative flex h-10 flex-col items-center justify-center rounded-xl border text-xs font-semibold tabular-nums transition-all sm:h-11 sm:text-sm ${cellStyle} ${
                            isSelected
                              ? "ring-2 ring-sky-500 ring-offset-1 ring-offset-[var(--surface)] dark:ring-sky-400"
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
                        className="flex h-10 items-center justify-center rounded-xl text-xs font-medium tabular-nums text-[var(--ink-muted)] opacity-25 sm:h-11"
                      >
                        {nextDay}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--border-subtle)] pt-4 text-[11px] font-medium text-[var(--ink-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              <span>Sudah absen</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-500" aria-hidden="true" />
              <span>Tidak absen</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-sky-500" aria-hidden="true" />
              <span>Hari ini</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400" aria-hidden="true" />
              <span>Libur</span>
            </span>
          </div>
        </div>

        {/* PANEL KANAN: Statistik & Detail Tanggal Terpilih */}
        <div className="flex flex-col justify-between gap-5 border-t border-[var(--border-subtle)] p-5 sm:p-6 lg:col-span-5 lg:border-t-0 lg:border-l">
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  Sudah Absen
                </p>
                <p className="mt-1 font-display text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {summary.attended}
                </p>
              </div>

              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3">
                <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                  Tidak Absen
                </p>
                <p className="mt-1 font-display text-2xl font-bold tabular-nums text-rose-700 dark:text-rose-300">
                  {summary.missed}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3">
                <p className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  Libur
                </p>
                <p className="mt-1 font-display text-2xl font-bold tabular-nums text-[var(--ink)]">
                  {summary.holiday}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/65 p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--ink)]">Tingkat Kehadiran</span>
                <span className="font-mono-num font-bold tabular-nums text-[var(--ink)]">
                  {summary.ratePercent !== null ? `${summary.ratePercent}%` : "—"}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--surface)]">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${summary.ratePercent ?? 0}%` }}
                />
              </div>
              <p className="mt-2 text-[11px] text-[var(--ink-muted)]">
                {summary.activeDays > 0
                  ? `${summary.attended} dari ${summary.activeDays} hari aktif bulan ini`
                  : "Belum ada hari aktif yang selesai pada bulan ini."}
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)]/70 p-4">
            {selectedDayItem ? (
              <>
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                      Detail Tanggal
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGE_META[selectedDayItem.status].className
                      }`}
                    >
                      {STATUS_BADGE_META[selectedDayItem.status].label}
                    </span>
                  </div>

                  <p className="font-display text-base font-bold text-[var(--ink)]">
                    {formatWibDateIndonesian(selectedDayItem.dateWib)}
                  </p>

                  <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
                    {selectedDayItem.status === "attended"
                      ? selectedDayItem.confirmedAtWib
                        ? `Sudah dikonfirmasi pukul ${selectedDayItem.confirmedAtWib} ${
                            selectedDayItem.source === "whatsapp"
                              ? "melalui WhatsApp."
                              : selectedDayItem.source === "email"
                                ? "melalui Email."
                                : selectedDayItem.source === "manual"
                                  ? "melalui dashboard."
                                  : "lewat link konfirmasi."
                          }`
                        : "Sudah tercatat absen pada tanggal ini."
                      : selectedDayItem.status === "missed"
                        ? "Belum ada catatan absen pada tanggal ini."
                        : selectedDayItem.status === "holiday"
                          ? selectedDayItem.holidayLabel
                            ? `Termasuk ${selectedDayItem.holidayLabel.toLowerCase()}.`
                            : "Termasuk jadwal hari libur."
                          : selectedDayItem.status === "today_pending"
                            ? "Hari ini masih berjalan dan menunggu konfirmasi absen."
                            : selectedDayItem.status === "future"
                              ? selectedDayItem.holidayLabel
                                ? `Tanggal belum berlangsung (${selectedDayItem.holidayLabel.toLowerCase()}).`
                                : "Tanggal ini belum berlangsung."
                              : "Tanggal ini berada sebelum pencatatan riwayat dimulai."}
                  </p>
                </div>

                {actionError ? (
                  <p role="alert" className="text-xs font-medium text-[var(--danger-fg)]">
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
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-500/15 disabled:opacity-55 dark:text-rose-300"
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
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-55"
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
                  <div className="rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--surface)] px-3 py-2 text-center text-[11px] text-[var(--ink-muted)]">
                    Koreksi status tersedia mulai tanggal berlaku.
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center text-xs text-[var(--ink-muted)]">
                Memuat detail tanggal...
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
