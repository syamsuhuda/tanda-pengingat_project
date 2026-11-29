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
        text: body.message ?? "Libur rutin mingguan tersimpan.",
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
      setFeedback({ type: "error", text: "Pilih tanggal libur terlebih dahulu." });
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
        text: body.message ?? "Tanggal libur ditambahkan.",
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
      className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 shadow-xs sm:p-6 ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="off-days-heading"
            className="font-display text-lg font-semibold text-[var(--ink)]"
          >
            Jadwal Libur
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            Atur hari libur rutin mingguan atau tanggal khusus shift (WIB).
          </p>
        </div>
      </div>

      {/* Bagian 1: Libur Rutin Mingguan (Berulang) */}
      <div className="mt-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Repeat className="h-3.5 w-3.5 text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
            <h3 className="text-xs font-bold text-[var(--ink)]">
              Libur Rutin Mingguan (Berulang)
            </h3>
          </div>
          {weeklyDraft.length > 0 ? (
            <span className="font-mono-num rounded-md bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
              {weeklyDraft.length} hari/mgg
            </span>
          ) : null}
        </div>

        <div
          className="grid grid-cols-7 gap-1.5"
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
                className={`flex min-h-[42px] items-center justify-center rounded-xl border text-xs font-semibold transition-colors active:scale-[0.97] disabled:opacity-50 ${
                  selected
                    ? "border-[var(--accent)] bg-[var(--accent-tint)] text-[var(--accent)] shadow-xs"
                    : "border-[var(--border-control)] bg-[var(--surface-elevated)] text-[var(--ink-muted)] hover:text-[var(--ink)]"
                }`}
              >
                {option.short}
              </button>
            );
          })}
        </div>

        <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
          {weeklySummary.isNone ? (
            <>
              Tidak ada libur rutin · <strong className="text-[var(--ink)]">Bot aktif setiap hari</strong>
            </>
          ) : weeklySummary.isAllOff ? (
            <span className="inline-flex items-start gap-1.5 font-medium text-[var(--warning-fg)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Semua hari dipilih libur rutin; bot otomatis tidak akan berjalan di hari apa pun.</span>
            </span>
          ) : (
            <>
              Libur rutin: <strong className="text-[var(--ink)]">{weeklySummary.offDaysText}</strong> · Bot aktif:{" "}
              <strong className="text-[var(--ink)]">{weeklySummary.activeDaysText}</strong>
            </>
          )}
        </p>

        {weeklyFeedback ? (
          <div
            role={weeklyFeedback.type === "error" ? "alert" : "status"}
            className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
              weeklyFeedback.type === "error"
                ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]"
                : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"
            }`}
          >
            {weeklyFeedback.type === "error" ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
            )}
            <span>{weeklyFeedback.text}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={savingWeekly || !hasWeeklyChanges}
            onClick={() => void saveWeeklyOffDays()}
            className={`inline-flex min-h-[40px] items-center justify-center rounded-xl px-4 text-xs font-semibold transition-all active:scale-[0.98] disabled:cursor-not-allowed ${
              hasWeeklyChanges
                ? "bg-[var(--ink)] text-[var(--bg)] hover:opacity-90"
                : "border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--ink-muted)] opacity-60"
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
              className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)]"
            >
              Batal
            </button>
          ) : null}
        </div>
      </div>

      {/* Bagian 2: Libur Tanggal Khusus (Shift / Insidental) */}
      <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-xs font-bold text-[var(--ink)]">
              Libur Tanggal Khusus (Shift / Insidental)
            </h3>
            <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
              {upcomingOffDays.length === 0
                ? "Belum ada tanggal libur khusus mendatang."
                : `${upcomingOffDays.length} tanggal libur khusus terjadwal.`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setFormOpen((prev) => !prev);
              setFeedback(null);
            }}
            aria-expanded={formOpen}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-xs font-semibold text-[var(--ink)] transition-colors hover:bg-[var(--surface-muted)] active:scale-[0.98]"
          >
            <Plus
              className={`h-3.5 w-3.5 transition-transform ${formOpen ? "rotate-45" : ""}`}
              strokeWidth={2}
              aria-hidden="true"
            />
            <span>{formOpen ? "Tutup" : "Tambah Tanggal"}</span>
          </button>
        </div>

        {formOpen ? (
          <form
            onSubmit={addCustomDate}
            className="mt-3 space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5"
          >
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="off-day-date"
                  className="block text-xs font-semibold text-[var(--ink)]"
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
                  className="font-mono-num mt-1 min-h-[44px] w-full min-w-0 max-w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3 text-base text-[var(--ink)] sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="off-day-note"
                  className="block text-xs font-semibold text-[var(--ink)]"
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
                  className="mt-1 min-h-[44px] w-full min-w-0 rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3 text-base text-[var(--ink)] placeholder:text-[var(--ink-muted)] sm:text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busyKey !== null}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-[var(--bg)] transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
            >
              <CalendarOff className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span>{busyKey === "custom" ? "Menyimpan..." : "Simpan Tanggal Libur"}</span>
            </button>
          </form>
        ) : null}

        {feedback ? (
          <div
            role={feedback.type === "error" ? "alert" : "status"}
            className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
              feedback.type === "error"
                ? "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]"
                : "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"
            }`}
          >
            {feedback.type === "error" ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
            ) : (
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </div>
        ) : null}

        <div className="mt-3">
          {upcomingOffDays.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--ink-muted)]">
              Tambahkan tanggal cuti atau libur shift satu kali lewat tombol <strong>+ Tambah Tanggal</strong>.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {upcomingOffDays.map((item) => (
                <div
                  key={item.date}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[var(--off-border)] bg-[var(--off-bg)] py-1 pr-1 pl-2.5 text-xs font-semibold text-[var(--off-fg)]"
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
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-black/15 dark:hover:bg-white/15 disabled:opacity-40 sm:h-7 sm:w-7"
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
