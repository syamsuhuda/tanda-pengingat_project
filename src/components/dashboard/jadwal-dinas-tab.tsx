"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  UserCheck,
} from "lucide-react";
import {
  DEFAULT_SHIFT_TIMES,
  type ScheduleMonthRecord,
  type ScheduleProfile,
  type ShiftCountsSummary,
  type ShiftTimesMap,
} from "@/lib/schedule-schema";

const INDONESIAN_MONTHS = [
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
  const y = Number(yStr);
  const m = Number(mStr);
  return `${INDONESIAN_MONTHS[m - 1] ?? mStr} ${y}`;
}

function shiftMonth(monthYyyyMm: string, delta: number): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function maskAccessUrl(url: string): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.origin}/api/schedule/auth?token=••••••••••••••••`;
  } catch {
    return url.slice(0, 32) + "••••••••";
  }
}

function isCrossMidnight(start: string, end: string): boolean {
  return end <= start;
}

const SHIFT_TIME_KEYS: Array<keyof ShiftTimesMap> = ["P", "S", "M", "T", "MN"];

interface JadwalDinasTabProps {
  todayWib: string;
  onScheduleChanged?: () => void;
}

export function JadwalDinasTab({ todayWib, onScheduleChanged }: JadwalDinasTabProps) {
  const [selectedMonth, setSelectedMonth] = useState(() => todayWib.slice(0, 7));

  const [fullName, setFullName] = useState("");
  const [aliasesText, setAliasesText] = useState("");
  const [rowNumberText, setRowNumberText] = useState("");
  const [nip, setNip] = useState("");
  const [unitName, setUnitName] = useState("");
  const [shiftTimes, setShiftTimes] = useState<ShiftTimesMap>(DEFAULT_SHIFT_TIMES);
  const [accessUrl, setAccessUrl] = useState("");

  const [monthExists, setMonthExists] = useState(false);
  const [monthRecord, setMonthRecord] = useState<ScheduleMonthRecord | null>(null);
  const [monthCounts, setMonthCounts] = useState<ShiftCountsSummary | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingMonth, setDeletingMonth] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  async function handleDeleteActiveMonth() {
    setDeletingMonth(true);
    setFeedback(null);
    try {
      const response = await fetch(
        `/api/schedule?month=${encodeURIComponent(selectedMonth)}`,
        {
          method: "DELETE",
          cache: "no-store",
        },
      );
      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({ kind: "err", text: body.message ?? "Gagal menghapus jadwal." });
        return;
      }

      setMonthExists(false);
      setMonthRecord(null);
      setMonthCounts(null);
      setDeleteModalOpen(false);
      setFeedback({
        kind: "ok",
        text: `Jadwal ${formatMonthLabel(selectedMonth)} berhasil dihapus.`,
      });
      onScheduleChanged?.();
    } catch {
      setFeedback({ kind: "err", text: "Terjadi kendala saat menghapus jadwal." });
    } finally {
      setDeletingMonth(false);
    }
  }

  const loadData = useCallback(async (targetMonth: string, initial = false) => {
    if (initial) {
      setLoading(true);
    } else {
      setLoadingMonth(true);
    }

    try {
      const [profileRes, monthRes] = await Promise.all([
        fetch("/api/schedule/profile", { cache: "no-store" }),
        fetch(`/api/schedule?month=${encodeURIComponent(targetMonth)}`, { cache: "no-store" }),
      ]);

      const profileBody = (await profileRes.json()) as {
        ok: boolean;
        data?: { profile: ScheduleProfile; accessUrl?: string };
      };
      if (profileRes.ok && profileBody.ok && profileBody.data) {
        const p = profileBody.data.profile;
        setFullName(p.fullName);
        setAliasesText(p.aliases.join(", "));
        setRowNumberText(
          p.rowNumber !== null && p.rowNumber !== undefined ? String(p.rowNumber) : "",
        );
        setNip(p.nip);
        setUnitName(p.unitName);
        setShiftTimes(p.shiftTimes);
        if (profileBody.data.accessUrl) {
          setAccessUrl(profileBody.data.accessUrl);
        }
      }

      const monthBody = (await monthRes.json()) as {
        ok: boolean;
        data?: {
          exists: boolean;
          record: ScheduleMonthRecord;
          counts: ShiftCountsSummary;
        };
      };
      if (monthRes.ok && monthBody.ok && monthBody.data) {
        setMonthExists(monthBody.data.exists);
        setMonthRecord(monthBody.data.record);
        setMonthCounts(monthBody.data.counts);
      }
    } catch {
      setFeedback({ kind: "err", text: "Gagal memuat data jadwal dinas." });
    } finally {
      setLoading(false);
      setLoadingMonth(false);
    }
  }, []);

  useEffect(() => {
    void loadData(selectedMonth, true);
  }, [loadData, selectedMonth]);

  async function handleSaveProfile(rotateToken = false) {
    if (!fullName.trim()) {
      setFeedback({
        kind: "err",
        text: "Nama Lengkap sesuai kertas jadwal wajib diisi.",
      });
      return;
    }

    let parsedRowNumber: number | null = null;
    const trimmedRow = rowNumberText.trim();
    if (trimmedRow) {
      const num = Number(trimmedRow);
      if (!Number.isInteger(num) || num < 1 || num > 99) {
        setFeedback({
          kind: "err",
          text: "No. Urut di tabel harus berupa angka bulat antara 1 sampai 99.",
        });
        return;
      }
      parsedRowNumber = num;
    }

    if (rotateToken) {
      setRotatingToken(true);
    } else {
      setSavingProfile(true);
    }
    setFeedback(null);

    try {
      const seenLower = new Set<string>();
      const aliases: string[] = [];
      for (const part of aliasesText.split(",")) {
        const cleaned = part.trim();
        if (!cleaned) continue;
        const lower = cleaned.toLowerCase();
        if (!seenLower.has(lower)) {
          seenLower.add(lower);
          aliases.push(cleaned);
        }
      }

      const response = await fetch("/api/schedule/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          aliases,
          rowNumber: parsedRowNumber,
          nip: nip.trim(),
          unitName: unitName.trim(),
          shiftTimes,
          rotateToken,
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { profile: ScheduleProfile; accessUrl?: string };
      };

      if (!response.ok || !body.ok || !body.data) {
        setFeedback({ kind: "err", text: body.message ?? "Gagal menyimpan profil jadwal." });
        return;
      }

      if (body.data.accessUrl) {
        setAccessUrl(body.data.accessUrl);
      }
      setConfirmRotate(false);
      setFeedback({
        kind: "ok",
        text: body.message ?? "Profil jadwal dinas berhasil disimpan.",
      });
      onScheduleChanged?.();
    } catch {
      setFeedback({ kind: "err", text: "Terjadi kendala saat menyimpan profil." });
    } finally {
      setSavingProfile(false);
      setRotatingToken(false);
    }
  }

  async function handleCopyLink() {
    if (!accessUrl) return;
    try {
      await navigator.clipboard.writeText(accessUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      setFeedback({ kind: "err", text: "Gagal menyalin link. Coba salin secara manual." });
    }
  }

  function updateShiftTimeField(
    code: keyof ShiftTimesMap,
    field: "start" | "end" | "label",
    value: string,
  ) {
    setShiftTimes((prev) => ({
      ...prev,
      [code]: {
        ...prev[code],
        [field]: value,
      },
    }));
  }

  if (loading) {
    return (
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
        <RefreshCw className="mx-auto h-6 w-6 animate-spin text-[var(--accent)]" />
        <p className="mt-3 text-sm font-medium text-[var(--ink)]">
          Memuat pengaturan &amp; ringkasan jadwal dinas...
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.kind === "ok"
              ? "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]"
              : "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]"
          }`}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* KOLOM KIRI: Pengaturan Profil & Jam Shift */}
        <section className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 shadow-xs sm:p-6 lg:col-span-6">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--accent-tint)] text-[var(--accent)]">
                <UserCheck className="h-4 w-4" strokeWidth={2} />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[var(--ink)] sm:text-lg">
                  Profil Pemilik &amp; Jam Shift
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Dipakai untuk mengunci baris yang tepat saat membaca foto jadwal.
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="schedule-fullname"
                  className="mb-1 block text-xs font-semibold text-[var(--ink)]"
                >
                  Nama Lengkap (sesuai kertas jadwal)
                </label>
                <input
                  id="schedule-fullname"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Contoh: Nama Lengkap sesuai daftar dinas"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--ink)]"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="schedule-aliases"
                  className="mb-1 block text-xs font-semibold text-[var(--ink)]"
                >
                  Variasi / Singkatan Nama (opsional, pisah koma)
                </label>
                <input
                  id="schedule-aliases"
                  type="text"
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="Contoh: Nama Panggilan, Singkatan di Excel"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--ink)]"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label
                      htmlFor="schedule-row-number"
                      className="mb-1 block text-xs font-semibold text-[var(--ink)]"
                    >
                      No. Urut di Tabel (opsional)
                    </label>
                    <input
                      id="schedule-row-number"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={99}
                      value={rowNumberText}
                      onChange={(e) => setRowNumberText(e.target.value)}
                      placeholder="Mis. 8"
                      className="font-mono-num min-h-[42px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--ink)]"
                    />
                  </div>

                  <div className="sm:col-span-4">
                    <label
                      htmlFor="schedule-nip"
                      className="mb-1 block text-xs font-semibold text-[var(--ink)]"
                    >
                      NIP (opsional)
                    </label>
                    <input
                      id="schedule-nip"
                      type="text"
                      value={nip}
                      onChange={(e) => setNip(e.target.value)}
                      placeholder="Nomor identitas pegawai"
                      className="font-mono-num min-h-[42px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--ink)]"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="schedule-unit"
                      className="mb-1 block text-xs font-semibold text-[var(--ink)]"
                    >
                      Unit / Ruangan (opsional)
                    </label>
                    <input
                      id="schedule-unit"
                      type="text"
                      value={unitName}
                      onChange={(e) => setUnitName(e.target.value)}
                      placeholder="Nama ruangan / unit"
                      className="min-h-[42px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface-elevated)] px-3 text-sm text-[var(--ink)]"
                    />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                  Jika No. Urut diisi (sesuai kolom NO di kertas), sistem akan langsung membidik baris tersebut dan tetap mencocokkannya dengan Nama Lengkap / Variasi Nama.
                </p>
              </div>
            </div>

            {/* Pengaturan Jam Default Shift */}
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="mb-2.5 text-xs font-bold uppercase tracking-wider text-[var(--ink-muted)]">
                Jam Default Shift (WIB)
              </p>
              <div className="space-y-2">
                {SHIFT_TIME_KEYS.map((code) => {
                  const cfg = shiftTimes[code];
                  const overnight = isCrossMidnight(cfg.start, cfg.end);
                  return (
                    <div
                      key={code}
                      className="grid grid-cols-12 items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2"
                    >
                      <div className="col-span-4 flex items-center gap-2">
                        <span className="inline-flex h-7 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-tint)] text-xs font-extrabold text-[var(--accent)]">
                          {code}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-[var(--ink)]">
                            {cfg.label}
                          </p>
                          {overnight ? (
                            <span className="inline-block text-[10px] font-semibold text-[var(--warning-fg)]">
                              Lintas hari (+1)
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="col-span-4">
                        <input
                          type="time"
                          aria-label={`Jam mulai shift ${code}`}
                          value={cfg.start}
                          onChange={(e) => updateShiftTimeField(code, "start", e.target.value)}
                          className="font-mono-num min-h-[36px] w-full rounded-lg border border-[var(--border-control)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]"
                        />
                      </div>

                      <div className="col-span-4">
                        <input
                          type="time"
                          aria-label={`Jam selesai shift ${code}`}
                          value={cfg.end}
                          onChange={(e) => updateShiftTimeField(code, "end", e.target.value)}
                          className="font-mono-num min-h-[36px] w-full rounded-lg border border-[var(--border-control)] bg-[var(--surface)] px-2 text-xs text-[var(--ink)]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveProfile(false)}
            disabled={savingProfile || rotatingToken}
            className="btn-primary-accent mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold disabled:opacity-60"
          >
            {savingProfile ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            <span>{savingProfile ? "Menyimpan..." : "Simpan Profil Jadwal"}</span>
          </button>
        </section>

        {/* KOLOM KANAN: Tautan Akses /jadwal & Ringkasan Bulan Aktif */}
        <div className="flex flex-col gap-6 lg:col-span-6">
          {/* Kartu 1: Tautan Akses Khusus /jadwal */}
          <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 shadow-xs sm:p-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--accent-tint)] text-[var(--accent)]">
                <ShieldCheck className="h-4 w-4" strokeWidth={2} />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-[var(--ink)] sm:text-lg">
                  Tautan Akses Khusus (/jadwal)
                </h2>
                <p className="text-xs text-[var(--ink-muted)]">
                  Bisa dibuka langsung oleh pasangan &amp; dipasang ke Home Screen HP tanpa PIN admin.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-3 py-2.5">
              <p className="font-mono-num truncate text-xs text-[var(--ink-muted)]">
                {accessUrl ? maskAccessUrl(accessUrl) : "Memuat tautan akses..."}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                disabled={!accessUrl}
                className="btn-primary-accent inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-bold disabled:opacity-50"
              >
                {copiedLink ? <Check className="h-4 w-4 shrink-0" /> : <Copy className="h-4 w-4 shrink-0" />}
                <span>{copiedLink ? "Tersalin!" : "Salin Link Akses"}</span>
              </button>

              <a
                href="/jadwal"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              >
                <ExternalLink className="h-4 w-4 shrink-0" />
                <span>Buka /jadwal</span>
              </a>

              {!confirmRotate ? (
                <button
                  type="button"
                  onClick={() => setConfirmRotate(true)}
                  className="inline-flex min-h-[42px] items-center justify-center whitespace-nowrap rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--ink-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                >
                  Reset Link
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3 py-2 text-xs text-[var(--warning-fg)] sm:col-span-3">
                  <span>Cabut link lama &amp; buat baru?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSaveProfile(true)}
                      disabled={rotatingToken}
                      className="rounded-lg bg-amber-600 px-2.5 py-1 font-bold text-white hover:bg-amber-700"
                    >
                      {rotatingToken ? "Proses..." : "Ya, Reset"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRotate(false)}
                      className="rounded-lg px-2 py-1 font-semibold hover:underline"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Kartu 2: Ringkasan Jadwal Bulan Aktif */}
          <section className="flex flex-1 flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 shadow-xs sm:p-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarDays className="h-5 w-5 text-[var(--accent)]" />
                  <h2 className="font-display text-base font-bold text-[var(--ink)] sm:text-lg">
                    Ringkasan Bulan Aktif
                  </h2>
                </div>

                <div className="flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedMonth((m) => shiftMonth(m, -1))}
                    disabled={loadingMonth}
                    aria-label="Bulan sebelumnya"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="min-w-[116px] text-center text-xs font-bold text-[var(--ink)]">
                    {loadingMonth ? "Memuat..." : formatMonthLabel(selectedMonth)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMonth((m) => shiftMonth(m, 1))}
                    disabled={loadingMonth}
                    aria-label="Bulan berikutnya"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {monthExists && monthRecord && monthCounts ? (
                <div className="mt-4 space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--success-border)] bg-[var(--success-bg)] px-2.5 py-0.5 font-semibold text-[var(--success-fg)]">
                      Tersimpan
                    </span>
                    <span className="text-[var(--ink-muted)]">
                      Total hari kerja:{" "}
                      <strong className="text-[var(--ink)]">
                        {monthCounts.P + monthCounts.S + monthCounts.M + monthCounts.T + monthCounts.MN} shift
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    {(
                      [
                        { label: "Pagi", val: monthCounts.P },
                        { label: "Siang", val: monthCounts.S },
                        { label: "Malam", val: monthCounts.M },
                        { label: "Libur", val: monthCounts.L },
                        { label: "Cuti", val: monthCounts.C },
                      ] as const
                    ).map((pill) => (
                      <div
                        key={pill.label}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 py-2.5 text-center"
                      >
                        <div className="text-[11px] font-medium text-[var(--ink-muted)]">
                          {pill.label}
                        </div>
                        <div className="font-mono-num mt-0.5 text-base font-bold text-[var(--ink)]">
                          {pill.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  {(monthCounts.T > 0 || monthCounts.MN > 0) ? (
                    <div className="flex flex-wrap gap-2 text-xs text-[var(--ink-muted)]">
                      {monthCounts.T > 0 ? (
                        <span className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1">
                          Tanggung (T): <strong className="text-[var(--ink)]">{monthCounts.T}</strong>
                        </span>
                      ) : null}
                      {monthCounts.MN > 0 ? (
                        <span className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1">
                          Malam Khusus (MN): <strong className="text-[var(--ink)]">{monthCounts.MN}</strong>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="mt-5 rounded-xl border border-dashed border-[var(--border-control)] bg-[var(--surface-elevated)] p-5 text-center">
                  <p className="text-sm font-semibold text-[var(--ink)]">
                    Belum ada jadwal untuk {formatMonthLabel(selectedMonth)}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    Unggah foto kertas jadwal atau file Excel di halaman /jadwal untuk mengisi otomatis.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <a
                href="/jadwal"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary-accent inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold"
              >
                <ExternalLink className="h-4 w-4" />
                <span>{monthExists ? "Edit di /jadwal" : "Unggah & Atur di /jadwal"}</span>
              </a>

              {monthExists ? (
                <>
                  <a
                    href={`/api/schedule/ics?month=${encodeURIComponent(selectedMonth)}&includeOff=0`}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3.5 text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                  >
                    <Download className="h-4 w-4" />
                    <span>Unduh .ics</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setDeleteModalOpen(true)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 text-xs font-bold text-[var(--danger-fg)] hover:opacity-90"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Hapus</span>
                  </button>
                </>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {deleteModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Hapus Jadwal Bulan Ini?"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
          onClick={() => (!deletingMonth ? setDeleteModalOpen(false) : undefined)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-5 text-[var(--ink)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold">Hapus Jadwal Bulan Ini?</h3>
            <p className="mt-2 text-xs leading-relaxed text-[var(--ink-muted)] sm:text-sm">
              Semua shift dan keterangan di bulan{" "}
              <strong className="text-[var(--ink)]">{formatMonthLabel(selectedMonth)}</strong> akan
              dihapus dan dikosongkan. Warna seragam harian tetap tersimpan.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteModalOpen(false)}
                disabled={deletingMonth}
                className="min-h-[42px] rounded-xl border border-[var(--border-control)] bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteActiveMonth()}
                disabled={deletingMonth}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingMonth ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                <span>{deletingMonth ? "Menghapus..." : "Ya, Hapus Jadwal"}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
