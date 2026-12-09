"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, CalendarOff, Check, Plus, Repeat, X } from "lucide-react";
import {
  formatWibDateCompactIndonesian,
  formatWeeklyOffDaysSummary,
  normalizeWeeklyOffDays,
  WEEKDAY_OPTIONS,
} from "@/lib/timezone";
import type { OffDayEntry } from "@/lib/types";

interface OffDaysCardProps {
  todayWib: string;
  tomorrowWib: string;
  upcomingOffDays: OffDayEntry[];
  weeklyOffDays: number[];
  onChanged: () => Promise<void>;
  className?: string;
}

function areDayArraysEqual(a: number[], b: number[]): boolean {
  const normA = normalizeWeeklyOffDays(a);
  const normB = normalizeWeeklyOffDays(b);
  if (normA.length !== normB.length) return false;
  return normA.every((val, idx) => val === normB[idx]);
}

export function OffDaysCard({
  todayWib,
  tomorrowWib,
  upcomingOffDays,
  weeklyOffDays,
  onChanged,
  className = "",
}: OffDaysCardProps) {
  const [weeklyDraft, setWeeklyDraft] = useState<number[]>(() =>
    normalizeWeeklyOffDays(weeklyOffDays),
  );
  const [weeklyDirty, setWeeklyDirty] = useState(false);
  const [savingWeekly, setSavingWeekly] = useState(false);
  const [weeklyFeedback, setWeeklyFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [dateInput, setDateInput] = useState(tomorrowWib);
  const [noteInput, setNoteInput] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const serverWeeklySignature = normalizeWeeklyOffDays(weeklyOffDays).join(",");

  useEffect(() => {
    if (!weeklyDirty) {
      const parsed = serverWeeklySignature
        ? serverWeeklySignature.split(",").map((val) => Number(val))
        : [];
      setWeeklyDraft(normalizeWeeklyOffDays(parsed));
    }
  }, [serverWeeklySignature, weeklyDirty]);

  useEffect(() => {
    if (!formOpen) {
      setDateInput(tomorrowWib);
    }
  }, [tomorrowWib, formOpen]);

  const weeklySummary = useMemo(
    () => formatWeeklyOffDaysSummary(weeklyDraft),
    [weeklyDraft],
  );
  const hasWeeklyChanges = useMemo(
    () => !areDayArraysEqual(weeklyDraft, weeklyOffDays),
    [weeklyDraft, weeklyOffDays],
  );

  function toggleWeekday(day: number) {
    setWeeklyDraft((prev) => {
      const exists = prev.includes(day);
      const next = exists ? prev.filter((item) => item !== day) : [...prev, day];
      return normalizeWeeklyOffDays(next);
    });
    setWeeklyDirty(true);
    if (weeklyFeedback) setWeeklyFeedback(null);
  }

  async function saveWeeklyOffDays() {
    setSavingWeekly(true);
    setWeeklyFeedback(null);

    try {
      const response = await fetch("/api/attendance/off-days", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weeklyOffDays: weeklyDraft }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { weeklyOffDays?: number[] };
      };

      if (!response.ok || !body.ok) {
        setWeeklyFeedback({
          type: "error",
          text: body.message ?? "Gagal menyimpan jadwal libur rutin.",
        });
        return;
      }

      if (body.data?.weeklyOffDays) {
        setWeeklyDraft(normalizeWeeklyOffDays(body.data.weeklyOffDays));
      }
      setWeeklyDirty(false);
      setWeeklyFeedback({
        type: "success",
        text: body.message ?? "Libur rutin udah kesimpan!",
      });
      await onChanged();
    } catch {
      setWeeklyFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan libur rutin.",
      });
    } finally {
      setSavingWeekly(false);
    }
  }

  async function addCustomDate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dateInput) {
      setFeedback({ type: "error", text: "Pilih tanggal libur dulu ya." });
      return;
    }

    setBusyKey("custom");
    setFeedback(null);

    try {
      const response = await fetch("/api/attendance/off-days", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dates: [dateInput],
          note: noteInput.trim() || undefined,
        }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menambahkan tanggal libur.",
        });
        return;
      }

      setNoteInput("");
      setFormOpen(false);
      setFeedback({
        type: "success",
        text: body.message ?? "Tanggal libur udah kesimpan!",
      });
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan tanggal libur.",
      });
    } finally {
      setBusyKey(null);
    }
  }

  async function removeDate(dateWib: string) {
    setBusyKey(dateWib);
    setFeedback(null);

    try {
      const response = await fetch(
        `/api/attendance/off-days?date=${encodeURIComponent(dateWib)}`,
        { method: "DELETE" },
      );

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menghapus tanggal libur.",
        });
        return;
      }

      setFeedback({
        type: "success",
        text: body.message ?? "Tanggal libur dibatalkan.",
      });
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menghapus tanggal libur.",
      });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section
      aria-labelledby="off-days-heading"
      className={`stationery-card flex h-full min-w-0 flex-col justify-between overflow-hidden p-4 sm:p-6 ${className}`}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="off-days-heading"
              className="font-display text-lg font-extrabold text-[var(--ink-primary)]"
            >
              Jadwal Libur
            </h2>
            <p className="mt-0.5 text-xs font-medium text-[var(--ink-secondary)]">
              Atur libur rutin mingguan atau tanggal cuti khusus (WIB).
            </p>
          </div>
        </div>

        {/* Bagian 1: Libur Rutin Mingguan */}
        <div className="mt-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Repeat className="h-4 w-4 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
              <h3 className="text-xs font-extrabold text-[var(--ink-primary)]">
                Libur Rutin Mingguan
              </h3>
            </div>
            {weeklyDraft.length > 0 ? (
              <span className="font-mono-num rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--hero-dark)]">
                {weeklyDraft.length} hari/mgg
              </span>
            ) : null}
          </div>

          <div
            className="grid grid-cols-7 gap-1 sm:gap-1.5"
            role="group"
            aria-label="Pilih hari libur rutin mingguan"
          >
            {WEEKDAY_OPTIONS.map((option) => {
              const selected = weeklyDraft.includes(option.day);
              return (
                <button
                  key={option.day}
                  type="button"
                  aria-pressed={selected}
                  title={`Libur rutin hari ${option.full}`}
                  disabled={savingWeekly}
                  onClick={() => toggleWeekday(option.day)}
                  className={`tactile-squish flex min-h-[44px] items-center justify-center rounded-xl border-2 border-[var(--border-ink)] px-0.5 text-[11px] font-extrabold disabled:opacity-50 sm:text-xs ${
                    selected
                      ? "bg-[var(--hero)] text-white"
                      : "bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:bg-[var(--hero-tint)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {option.short}
                </button>
              );
            })}
          </div>

          <p className="text-xs font-medium leading-relaxed text-[var(--ink-secondary)]">
            {weeklySummary.isNone ? (
              <>
                Nggak ada libur rutin · <strong className="text-[var(--ink-primary)]">Bot aktif tiap hari</strong>
              </>
            ) : weeklySummary.isAllOff ? (
              <span className="inline-flex items-start gap-1.5 font-bold text-[var(--pastel-amber-fg)]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Semua hari dipilih libur rutin, jadi bot otomatis nggak jalan di hari apa pun.</span>
              </span>
            ) : (
              <>
                Libur rutin: <strong className="text-[var(--ink-primary)]">{weeklySummary.offDaysText}</strong> · Aktif:{" "}
                <strong className="text-[var(--ink-primary)]">{weeklySummary.activeDaysText}</strong>
              </>
            )}
          </p>

          {weeklyFeedback ? (
            <div
              role={weeklyFeedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2 text-xs font-bold ${
                weeklyFeedback.type === "error"
                  ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                  : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              }`}
            >
              {weeklyFeedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{weeklyFeedback.text}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingWeekly || !hasWeeklyChanges}
              onClick={() => void saveWeeklyOffDays()}
              className={`inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-xs font-extrabold disabled:cursor-not-allowed ${
                hasWeeklyChanges
                  ? "btn-hero"
                  : "border-2 border-[var(--border-dashed)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)] opacity-70"
              }`}
            >
              {savingWeekly ? "Menyimpan..." : "Simpan Libur Rutin"}
            </button>

            {hasWeeklyChanges ? (
              <button
                type="button"
                disabled={savingWeekly}
                onClick={() => {
                  setWeeklyDraft(normalizeWeeklyOffDays(weeklyOffDays));
                  setWeeklyDirty(false);
                  setWeeklyFeedback(null);
                }}
                className="btn-secondary inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-xs font-bold"
              >
                Batal
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bagian 2: Libur Tanggal Khusus */}
      <div className="mt-5 border-t-2 border-[var(--border-ink)] pt-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-extrabold text-[var(--ink-primary)]">
              Libur Tanggal Khusus (Shift / Cuti)
            </h3>
            {upcomingOffDays.length > 0 ? (
              <p className="mt-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                {upcomingOffDays.length} tanggal libur khusus tersimpan.
              </p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => {
              setFormOpen((prev) => !prev);
              setFeedback(null);
            }}
            aria-expanded={formOpen}
            className="btn-secondary inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold"
          >
            <Plus
              className={`h-3.5 w-3.5 transition-transform ${formOpen ? "rotate-45" : ""}`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
            <span>{formOpen ? "Tutup" : "Tambah Tanggal"}</span>
          </button>
        </div>

        {formOpen ? (
          <form
            onSubmit={addCustomDate}
            className="mt-3 space-y-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3.5"
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="off-day-date"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Tanggal (WIB)
                </label>
                <input
                  id="off-day-date"
                  type="date"
                  min={todayWib}
                  required
                  value={dateInput}
                  onChange={(event) => setDateInput(event.target.value)}
                  className="stationery-input font-mono-num mt-1 min-h-[44px] w-full min-w-0 max-w-full px-3 text-base sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="off-day-note"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Catatan (opsional)
                </label>
                <input
                  id="off-day-note"
                  type="text"
                  maxLength={160}
                  value={noteInput}
                  onChange={(event) => setNoteInput(event.target.value)}
                  placeholder="Libur shift, Cuti, Lepas jaga"
                  className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3 text-base sm:text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busyKey !== null}
              className="btn-hero inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
            >
              <CalendarOff className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span>{busyKey === "custom" ? "Menyimpan..." : "Simpan Tanggal Libur"}</span>
            </button>
          </form>
        ) : null}

        {feedback ? (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`mt-3 flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2 text-xs font-bold ${
              feedback.type === "error"
                ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
            }`}
          >
            {feedback.type === "error" ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        ) : null}

        <div className="mt-3">
          {upcomingOffDays.length === 0 ? (
            <p className="stationery-dashed-box px-3.5 py-3 text-xs font-medium text-[var(--ink-secondary)]">
              Belum ada tanggal libur khusus nih. Tekan <strong className="text-[var(--ink-primary)]">Tambah Tanggal</strong> kalau ada cuti atau libur shift.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {upcomingOffDays.map((item) => (
                <div
                  key={item.date}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] py-1 pr-1 pl-3 text-xs font-bold text-[var(--pastel-green-fg)]"
                >
                  <span className="truncate">
                    {formatWibDateCompactIndonesian(item.date)}
                    {item.note ? ` · ${item.note}` : ""}
                  </span>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void removeDate(item.date)}
                    aria-label={`Hapus libur ${formatWibDateCompactIndonesian(item.date)}`}
                    className="tactile-squish inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-transparent hover:border-[var(--border-ink)] hover:bg-[var(--surface-white)] disabled:opacity-40"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
