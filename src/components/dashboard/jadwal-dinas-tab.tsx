"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
  X,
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

const SHIFT_CODE_PILL_STYLE: Record<keyof ShiftTimesMap, string> = {
  P: "bg-[var(--hero-soft)] text-[var(--hero-dark)]",
  S: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
  M: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]",
  T: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
  MN: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]",
};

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
  const currentRevisionRef = useRef<number>(0);
  const activeMonthRef = useRef<string>(selectedMonth);
  const syncInFlightRef = useRef<boolean>(false);

  activeMonthRef.current = selectedMonth;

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
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { revision?: number };
      };
      if (!response.ok || !body.ok) {
        setFeedback({ kind: "err", text: body.message ?? "Gagal menghapus jadwal." });
        return;
      }

      if (typeof body.data?.revision === "number") {
        currentRevisionRef.current = body.data.revision;
      }

      setMonthExists(false);
      setMonthRecord(null);
      setMonthCounts(null);
      setDeleteModalOpen(false);
      setFeedback({
        kind: "ok",
        text: `Jadwal ${formatMonthLabel(selectedMonth)} udah dihapus.`,
      });
      onScheduleChanged?.();
    } catch {
      setFeedback({ kind: "err", text: "Ada kendala koneksi waktu hapus jadwal." });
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
          revision?: number;
          counts: ShiftCountsSummary;
        };
      };
      if (monthRes.ok && monthBody.ok && monthBody.data) {
        if (targetMonth === activeMonthRef.current) {
          currentRevisionRef.current =
            typeof monthBody.data.revision === "number" ? monthBody.data.revision : 0;
          setMonthExists(monthBody.data.exists);
          setMonthRecord(monthBody.data.record);
          setMonthCounts(monthBody.data.counts);
        }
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

  const isSyncPaused =
    loading || loadingMonth || savingProfile || rotatingToken || deletingMonth || deleteModalOpen;

  const checkMonthRevision = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    if (isSyncPaused || syncInFlightRef.current) return;

    const targetMonth = activeMonthRef.current;
    syncInFlightRef.current = true;
    try {
      const metaRes = await fetch(
        `/api/schedule?month=${encodeURIComponent(targetMonth)}&metaOnly=1`,
        { cache: "no-store" },
      );
      if (!metaRes.ok || targetMonth !== activeMonthRef.current) return;
      const metaBody = (await metaRes.json()) as {
        ok: boolean;
        data?: { revision?: number };
      };
      const serverRev =
        metaBody.ok && typeof metaBody.data?.revision === "number" ? metaBody.data.revision : 0;
      if (serverRev <= currentRevisionRef.current) return;

      const fullRes = await fetch(`/api/schedule?month=${encodeURIComponent(targetMonth)}`, {
        cache: "no-store",
      });
      if (!fullRes.ok || targetMonth !== activeMonthRef.current) return;
      const fullBody = (await fullRes.json()) as {
        ok: boolean;
        data?: {
          exists: boolean;
          record: ScheduleMonthRecord;
          revision?: number;
          counts: ShiftCountsSummary;
        };
      };
      if (!fullBody.ok || !fullBody.data) return;

      const resolvedRev =
        typeof fullBody.data.revision === "number" ? fullBody.data.revision : serverRev;
      if (resolvedRev < currentRevisionRef.current) return;

      currentRevisionRef.current = resolvedRev;
      setMonthExists(fullBody.data.exists);
      setMonthRecord(fullBody.data.record);
      setMonthCounts(fullBody.data.counts);
    } catch {
      // Abaikan gangguan jaringan sementara.
    } finally {
      syncInFlightRef.current = false;
    }
  }, [isSyncPaused]);

  useEffect(() => {
    if (isSyncPaused) return;

    let intervalId: ReturnType<typeof setInterval> | null = null;
    const stopTimer = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
    };
    const startTimer = () => {
      if (intervalId !== null || document.visibilityState !== "visible") return;
      intervalId = setInterval(() => {
        void checkMonthRevision();
      }, 12_000);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkMonthRevision();
        startTimer();
      } else {
        stopTimer();
      }
    };
    const handleWakeUp = () => {
      if (document.visibilityState === "visible") {
        void checkMonthRevision();
      }
    };

    if (document.visibilityState === "visible") {
      startTimer();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleWakeUp);
    window.addEventListener("online", handleWakeUp);

    return () => {
      stopTimer();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleWakeUp);
      window.removeEventListener("online", handleWakeUp);
    };
  }, [checkMonthRevision, isSyncPaused]);

  async function handleSaveProfile(rotateToken = false) {
    if (!fullName.trim()) {
      setFeedback({
        kind: "err",
        text: "Nama Lengkap sesuai kertas jadwal wajib diisi ya.",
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
        text: body.message ?? "Profil jadwal dinas udah kesimpan!",
      });
      onScheduleChanged?.();
    } catch {
      setFeedback({ kind: "err", text: "Ada kendala koneksi saat menyimpan profil." });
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
      setFeedback({ kind: "err", text: "Gagal salin link. Coba salin manual ya." });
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
      <section className="stationery-card p-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
          <RefreshCw className="h-5 w-5 animate-spin" strokeWidth={2} aria-hidden="true" />
        </div>
        <p className="mt-3 text-sm font-bold text-[var(--ink-primary)]">
          Lagi muat profil &amp; ringkasan jadwal dinas...
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {feedback ? (
        <div
          role="status"
          className={`flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] px-4 py-3 text-sm font-bold ${
            feedback.kind === "ok"
              ? "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              : "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
          }`}
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch lg:gap-5">
        {/* KOLOM KIRI: Profil Pemilik & Jam Shift */}
        <section className="stationery-card flex min-w-0 flex-col justify-between overflow-hidden p-4 sm:p-6 lg:col-span-6">
          <div>
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
                <UserCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-[var(--ink-primary)] sm:text-lg">
                  Profil Pemilik &amp; Jam Shift
                </h2>
                <p className="text-xs font-medium text-[var(--ink-secondary)]">
                  Dipakai buat ngunci baris yang pas pas baca foto jadwal.
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  htmlFor="schedule-fullname"
                  className="mb-1 block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Nama Lengkap (sesuai kertas jadwal)
                </label>
                <input
                  id="schedule-fullname"
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nama lengkap sesuai daftar dinas"
                  className="stationery-input min-h-[44px] w-full px-3.5 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="schedule-aliases"
                  className="mb-1 block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Variasi / Singkatan Nama (opsional, pisah koma)
                </label>
                <input
                  id="schedule-aliases"
                  type="text"
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="Nama panggilan atau singkatan di Excel"
                  className="stationery-input min-h-[44px] w-full px-3.5 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="schedule-row-number"
                      className="mb-1.5 block whitespace-nowrap text-xs font-bold text-[var(--ink-primary)]"
                    >
                      No. Urut (opsional)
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
                      className="stationery-input font-mono-num h-[44px] w-full px-3 text-sm font-bold"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="schedule-nip"
                      className="mb-1.5 block whitespace-nowrap text-xs font-bold text-[var(--ink-primary)]"
                    >
                      NIP (opsional)
                    </label>
                    <input
                      id="schedule-nip"
                      type="text"
                      value={nip}
                      onChange={(e) => setNip(e.target.value)}
                      placeholder="Nomor identitas"
                      className="stationery-input font-mono-num h-[44px] w-full px-3 text-sm"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="schedule-unit"
                      className="mb-1.5 block whitespace-nowrap text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Unit / Ruangan
                    </label>
                    <input
                      id="schedule-unit"
                      type="text"
                      value={unitName}
                      onChange={(e) => setUnitName(e.target.value)}
                      placeholder="Nama ruangan / unit"
                      className="stationery-input h-[44px] w-full px-3 text-sm"
                    />
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-[var(--ink-secondary)]">
                  Kalau No. Urut diisi (sesuai kolom NO di kertas), sistem langsung bidik baris itu sambil tetap cocokin Nama Lengkap.
                </p>
              </div>
            </div>

            {/* Jam Default Shift */}
            <div className="mt-5 border-t-2 border-[var(--border-ink)] pt-4">
              <p className="mb-2.5 text-xs font-extrabold text-[var(--ink-primary)]">
                Jam Default Shift (WIB)
              </p>
              <div className="space-y-2">
                {SHIFT_TIME_KEYS.map((code) => {
                  const cfg = shiftTimes[code];
                  const overnight = isCrossMidnight(cfg.start, cfg.end);
                  return (
                    <div
                      key={code}
                      className="flex flex-col gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-3 py-2.5 sm:grid sm:grid-cols-12 sm:items-center sm:py-2"
                    >
                      <div className="flex items-center gap-2 sm:col-span-4">
                        <span
                          className={`inline-flex h-8 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] text-xs font-extrabold ${SHIFT_CODE_PILL_STYLE[code]}`}
                        >
                          {code}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                            {cfg.label}
                          </p>
                          {overnight ? (
                            <span className="inline-block text-[10px] font-bold text-[var(--pastel-amber-fg)]">
                              Lintas hari (+1)
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:col-span-8">
                        <input
                          type="time"
                          aria-label={`Jam mulai shift ${code}`}
                          value={cfg.start}
                          onChange={(e) => updateShiftTimeField(code, "start", e.target.value)}
                          className="stationery-input font-mono-num min-h-[40px] w-full min-w-0 px-2 text-xs font-bold"
                        />
                        <input
                          type="time"
                          aria-label={`Jam selesai shift ${code}`}
                          value={cfg.end}
                          onChange={(e) => updateShiftTimeField(code, "end", e.target.value)}
                          className="stationery-input font-mono-num min-h-[40px] w-full min-w-0 px-2 text-xs font-bold"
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
            className="btn-hero mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-extrabold disabled:opacity-60"
          >
            {savingProfile ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            )}
            <span>{savingProfile ? "Menyimpan..." : "Simpan Profil Jadwal"}</span>
          </button>
        </section>

        {/* KOLOM KANAN: Tautan Akses & Ringkasan Bulan Aktif */}
        <div className="flex flex-col gap-4 lg:col-span-6 lg:gap-5">
          {/* Kartu 1: Tautan Akses Khusus /jadwal */}
          <section className="stationery-card min-w-0 overflow-hidden p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]">
                <ShieldCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-[var(--ink-primary)] sm:text-lg">
                  Tautan Akses Khusus (/jadwal)
                </h2>
                <p className="text-xs font-medium text-[var(--ink-secondary)]">
                  Bisa dibuka langsung pasangan &amp; dipasang ke layar utama HP tanpa PIN admin.
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3.5 py-2.5">
              <p className="font-mono-num truncate text-xs font-bold text-[var(--hero-dark)]">
                {accessUrl ? maskAccessUrl(accessUrl) : "Lagi muat tautan akses..."}
              </p>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                disabled={!accessUrl}
                className="btn-hero inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-extrabold disabled:opacity-50"
              >
                {copiedLink ? (
                  <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{copiedLink ? "Tersalin!" : "Salin Link"}</span>
              </button>

              <a
                href="/jadwal"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-secondary inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-extrabold"
              >
                <ExternalLink className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Buka /jadwal</span>
              </a>

              {!confirmRotate ? (
                <button
                  type="button"
                  onClick={() => setConfirmRotate(true)}
                  className="btn-secondary inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full px-3.5 text-xs font-bold text-[var(--ink-secondary)]"
                >
                  Reset Link
                </button>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-3.5 py-2 text-xs font-bold text-[var(--pastel-amber-fg)] sm:col-span-3">
                  <span>Cabut link lama &amp; buat baru?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSaveProfile(true)}
                      disabled={rotatingToken}
                      className="btn-warning-pill rounded-full px-3 py-1.5 text-xs font-extrabold"
                    >
                      {rotatingToken ? "Proses..." : "Ya, Reset"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRotate(false)}
                      className="btn-secondary rounded-full px-3 py-1.5 text-xs font-bold"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* Kartu 2: Ringkasan Jadwal Bulan Aktif */}
          <section className="stationery-card flex min-w-0 flex-1 flex-col justify-between overflow-hidden p-4 sm:p-6">
            <div>
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
                    <CalendarDays className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  </span>
                  <h2 className="font-display text-base font-extrabold text-[var(--ink-primary)] sm:text-lg">
                    Ringkasan Bulan
                  </h2>
                </div>

                <div className="inline-flex w-full items-center justify-between gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-0.5 sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setSelectedMonth((m) => shiftMonth(m, -1))}
                    disabled={loadingMonth}
                    aria-label="Bulan sebelumnya"
                    className="tactile-squish inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)]"
                  >
                    <ChevronLeft className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                  <span className="font-mono-num min-w-[110px] text-center text-xs font-extrabold text-[var(--ink-primary)]">
                    {loadingMonth ? "Memuat..." : formatMonthLabel(selectedMonth)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedMonth((m) => shiftMonth(m, 1))}
                    disabled={loadingMonth}
                    aria-label="Bulan berikutnya"
                    className="tactile-squish inline-flex h-9 w-9 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)]"
                  >
                    <ChevronRight className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {monthExists && monthRecord && monthCounts ? (
                <div className="mt-4 space-y-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] px-3 py-0.5 font-extrabold text-[var(--pastel-green-fg)]">
                      Udah Tersimpan
                    </span>
                    <span className="font-medium text-[var(--ink-secondary)]">
                      Total hari kerja:{" "}
                      <strong className="font-mono-num font-extrabold text-[var(--ink-primary)]">
                        {monthCounts.P + monthCounts.S + monthCounts.M + monthCounts.T + monthCounts.MN} shift
                      </strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                    {(
                      [
                        { label: "Pagi", val: monthCounts.P, cls: "bg-[var(--hero-soft)] text-[var(--hero-dark)]" },
                        { label: "Siang", val: monthCounts.S, cls: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]" },
                        { label: "Malam", val: monthCounts.M, cls: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]" },
                        { label: "Libur", val: monthCounts.L, cls: "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]" },
                        { label: "Cuti", val: monthCounts.C, cls: "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]" },
                      ] as const
                    ).map((pill) => (
                      <div
                        key={pill.label}
                        className={`min-w-0 rounded-2xl border-2 border-[var(--border-ink)] px-1 py-2 text-center sm:px-1.5 sm:py-2.5 ${pill.cls}`}
                      >
                        <div className="truncate text-[10px] font-bold sm:text-[11px]">{pill.label}</div>
                        <div className="font-mono-num mt-0.5 text-base font-extrabold sm:text-lg">
                          {pill.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  {(monthCounts.T > 0 || monthCounts.MN > 0) ? (
                    <div className="flex flex-wrap gap-2 text-xs font-bold">
                      {monthCounts.T > 0 ? (
                        <span className="rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-3 py-1 text-[var(--pastel-amber-fg)]">
                          Tanggung (T): <strong className="font-mono-num">{monthCounts.T}</strong>
                        </span>
                      ) : null}
                      {monthCounts.MN > 0 ? (
                        <span className="rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-purple-bg)] px-3 py-1 text-[var(--pastel-purple-fg)]">
                          Malam Khusus (MN): <strong className="font-mono-num">{monthCounts.MN}</strong>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="stationery-dashed-box mt-5 p-6 text-center">
                  <p className="text-sm font-extrabold text-[var(--ink-primary)]">
                    Belum ada jadwal nih untuk {formatMonthLabel(selectedMonth)}
                  </p>
                  <p className="mt-1 text-xs font-medium text-[var(--ink-secondary)]">
                    Unggah foto kertas jadwal atau file Excel di halaman /jadwal dulu yuk.
                  </p>
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <a
                href="/jadwal"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-hero inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-xs font-extrabold"
              >
                <ExternalLink className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                <span>{monthExists ? "Edit di /jadwal" : "Unggah & Atur di /jadwal"}</span>
              </a>

              {monthExists ? (
                <>
                  <a
                    href={`/api/schedule/ics?month=${encodeURIComponent(selectedMonth)}&includeOff=0`}
                    className="btn-secondary inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
                  >
                    <Download className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span>Unduh .ics</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setDeleteModalOpen(true)}
                    className="btn-danger-pill inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span>Hapus</span>
                  </button>
                </>
              ) : null}
            </div>
          </section>
        </div>
      </div>

      {/* Bottom Sheet / Modal Konfirmasi Hapus Jadwal */}
      {deleteModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Hapus Jadwal Bulan Ini?"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
          onClick={() => (!deletingMonth ? setDeleteModalOpen(false) : undefined)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b-2 border-[var(--border-ink)] px-5 py-4">
              <h3 className="font-display text-lg font-extrabold text-[var(--ink-primary)]">
                Hapus Jadwal Bulan Ini?
              </h3>
              <button
                type="button"
                disabled={deletingMonth}
                onClick={() => setDeleteModalOpen(false)}
                aria-label="Tutup modal hapus"
                className="tactile-squish inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
            <div
              className="p-5"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            >
              <p className="text-xs font-medium leading-relaxed text-[var(--ink-secondary)] sm:text-sm">
                Semua shift dan keterangan di bulan{" "}
                <strong className="text-[var(--ink-primary)]">{formatMonthLabel(selectedMonth)}</strong> bakal
                dihapus dan dikosongin. Warna seragam harian tetap aman tersimpan.
              </p>
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  disabled={deletingMonth}
                  className="btn-secondary min-h-[44px] rounded-full px-3 text-xs font-bold disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteActiveMonth()}
                  disabled={deletingMonth}
                  className="btn-danger-pill inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-extrabold disabled:opacity-60"
                >
                  {deletingMonth ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : null}
                  <span>{deletingMonth ? "Menghapus..." : "Ya, Hapus"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
