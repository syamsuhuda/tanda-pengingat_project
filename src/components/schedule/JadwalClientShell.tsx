"use client";

import { useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ImageDown,
  Loader2,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  CanvaScheduleBoard,
  ResponsiveCanvaSchedulePreview,
} from "@/components/schedule/CanvaScheduleCanvas";
import {
  compressScheduleFileForUpload,
  isExcelScheduleFile,
  readImageDimensions,
  type ImageRotationDeg,
} from "@/lib/image-compress";
import {
  computeShiftCounts,
  type ExtraRoleColor,
  type ScheduleDayEntry,
  type ScheduleExportPreferences,
  type ScheduleLegendItem,
  type ScheduleMonthRecord,
  type ScheduleProfile,
  type ShiftCode,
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

const INDONESIAN_DAYS_FULL = [
  "Minggu",
  "Senin",
  "Selasa",
  "Rabu",
  "Kamis",
  "Jumat",
  "Sabtu",
] as const;

function formatMonthLabel(monthYyyyMm: string): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  return `${INDONESIAN_MONTHS[m - 1] ?? mStr} ${y}`;
}

function shiftMonthYyyyMm(monthYyyyMm: string, delta: number): string {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const date = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function formatDayDetailTitle(dateWib: string): string {
  const [y, m, d] = dateWib.split("-").map(Number);
  const dow = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  const dayName = INDONESIAN_DAYS_FULL[dow] ?? "";
  const monthName = INDONESIAN_MONTHS[(m ?? 1) - 1] ?? "";
  return `${dayName}, ${d} ${monthName} ${y}`;
}

const SHIFT_OPTIONS: Array<{ code: ShiftCode; label: string; hint: string }> = [
  { code: "P", label: "P", hint: "Pagi" },
  { code: "S", label: "S", hint: "Siang" },
  { code: "M", label: "M", hint: "Malam" },
  { code: "L", label: "L", hint: "Libur" },
  { code: "C", label: "C", hint: "Cuti" },
  { code: "T", label: "T", hint: "Tanggung" },
  { code: "MN", label: "MN", hint: "Malam Khusus" },
  { code: "", label: "—", hint: "Kosong" },
];

const EXTRA_ROLE_PRESETS: Array<{ label: string; color: ExtraRoleColor }> = [
  { label: "Tidak ada", color: "none" },
  { label: "PJ Shift", color: "pink" },
  { label: "Tim Code Blue", color: "blue" },
  { label: "Oncall", color: "teal" },
];

const EXTRA_COLOR_OPTIONS: Array<{ color: ExtraRoleColor; label: string; dotClass: string }> = [
  { color: "pink", label: "Pink", dotClass: "bg-pink-500" },
  { color: "blue", label: "Biru", dotClass: "bg-sky-500" },
  { color: "teal", label: "Toska", dotClass: "bg-teal-500" },
  { color: "amber", label: "Kuning", dotClass: "bg-amber-400" },
  { color: "purple", label: "Ungu", dotClass: "bg-purple-500" },
];

interface JadwalClientShellProps {
  initialMonth: string;
  initialRecord: ScheduleMonthRecord;
  initialProfile: ScheduleProfile;
}

export function JadwalClientShell({
  initialMonth,
  initialRecord,
  initialProfile,
}: JadwalClientShellProps) {
  const [month, setMonth] = useState(initialMonth);
  const [days, setDays] = useState<ScheduleDayEntry[]>(initialRecord.days);
  const [legend, setLegend] = useState<ScheduleLegendItem[]>(initialRecord.legend);
  const [reportedOffTotal, setReportedOffTotal] = useState<number | null>(
    initialRecord.reportedOffTotal,
  );
  const [warnings, setWarnings] = useState<string[]>(initialRecord.warnings);
  const [syncHolidays, setSyncHolidays] = useState<boolean>(initialRecord.syncEnabled);
  const [colorMode, setColorMode] = useState<ScheduleExportPreferences["colorMode"]>(
    initialRecord.exportPreferences.colorMode,
  );
  const [showExtraRole, setShowExtraRole] = useState<boolean>(
    initialRecord.exportPreferences.showExtraRole,
  );
  const [format, setFormat] = useState<ScheduleExportPreferences["format"]>(
    initialRecord.exportPreferences.format,
  );

  const [loadingMonth, setLoadingMonth] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [selectedDayNum, setSelectedDayNum] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastPreparedFiles, setLastPreparedFiles] = useState<File[]>([]);
  const [stagedPhotos, setStagedPhotos] = useState<
    Array<{
      id: string;
      file: File;
      previewUrl: string;
      width: number;
      height: number;
      rotationDeg: ImageRotationDeg;
    }>
  >([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const exportNodeRef = useRef<HTMLDivElement | null>(null);

  const counts = useMemo(() => computeShiftCounts(days), [days]);

  const flaggedDays = useMemo(
    () =>
      days
        .filter((d) => d.confidence === "low" || d.hasHandwrittenRevision)
        .map((d) => d.day),
    [days],
  );

  const selectedDayEntry = useMemo(
    () => (selectedDayNum !== null ? days.find((d) => d.day === selectedDayNum) ?? null : null),
    [days, selectedDayNum],
  );

  async function handleChangeMonth(delta: number) {
    const nextMonth = shiftMonthYyyyMm(month, delta);
    setLoadingMonth(true);
    setFeedback(null);
    setSelectedDayNum(null);

    try {
      const response = await fetch(`/api/schedule?month=${encodeURIComponent(nextMonth)}`, {
        cache: "no-store",
      });
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { record: ScheduleMonthRecord };
      };
      if (!response.ok || !body.ok || !body.data) {
        setFeedback({ kind: "err", text: body.message ?? "Gagal memuat bulan tersebut." });
        return;
      }

      const rec = body.data.record;
      setMonth(rec.month);
      setDays(rec.days);
      setLegend(rec.legend);
      setReportedOffTotal(rec.reportedOffTotal);
      setWarnings(rec.warnings);
      setSyncHolidays(rec.syncEnabled);
      setColorMode(rec.exportPreferences.colorMode);
      setShowExtraRole(rec.exportPreferences.showExtraRole);
      setFormat(rec.exportPreferences.format);
      setHasUnsavedChanges(false);
    } catch {
      setFeedback({ kind: "err", text: "Koneksi lagi bermasalah. Coba sebentar lagi ya." });
    } finally {
      setLoadingMonth(false);
    }
  }

  async function submitPreparedFiles(preparedFiles: File[]) {
    if (preparedFiles.length === 0) return;
    setParsing(true);
    setFeedback(null);
    setSelectedDayNum(null);

    try {
      const formData = new FormData();
      for (const file of preparedFiles) {
        formData.append("files", file);
      }
      formData.append("targetMonth", month);

      const response = await fetch("/api/schedule/parse", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: {
          draft: {
            month: string;
            days: ScheduleDayEntry[];
            legend: ScheduleLegendItem[];
            reportedOffTotal: number | null;
            warnings: string[];
          };
        };
      };

      if (!response.ok || !body.ok || !body.data) {
        setFeedback({
          kind: "err",
          text: body.message ?? "Jadwal belum berhasil dibaca. Coba ulangi sebentar lagi ya.",
        });
        return;
      }

      const draft = body.data.draft;
      setMonth(draft.month);
      setDays(draft.days);
      setLegend(draft.legend);
      setReportedOffTotal(draft.reportedOffTotal);
      setWarnings(draft.warnings);
      setHasUnsavedChanges(true);
      setStagedPhotos((prev) => {
        for (const item of prev) URL.revokeObjectURL(item.previewUrl);
        return [];
      });
      setFeedback({
        kind: "ok",
        text: "Jadwal berhasil dibaca! Cek sebentar kotaknya, lalu ketuk Simpan Jadwal.",
      });
    } catch (error) {
      setFeedback({
        kind: "err",
        text:
          error instanceof Error
            ? error.message
            : "Gagal membaca file jadwal. Silakan coba lagi.",
      });
    } finally {
      setParsing(false);
    }
  }

  function clearStagedPhotos() {
    setStagedPhotos((prev) => {
      for (const item of prev) URL.revokeObjectURL(item.previewUrl);
      return [];
    });
  }

  function rotateStagedPhoto(id: string, delta: 90 | 270) {
    setStagedPhotos((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, rotationDeg: ((item.rotationDeg + delta) % 360) as ImageRotationDeg }
          : item,
      ),
    );
  }

  function removeStagedPhoto(id: string) {
    setStagedPhotos((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  }

  async function handleStartReadStagedPhotos() {
    if (stagedPhotos.length === 0) return;
    setParsing(true);
    setFeedback(null);
    setSelectedDayNum(null);

    try {
      const maxLongestEdgePx = stagedPhotos.length === 1 ? 2800 : 2200;
      const preparedFiles = await Promise.all(
        stagedPhotos.map((item) =>
          compressScheduleFileForUpload(item.file, {
            rotationDeg: item.rotationDeg,
            maxLongestEdgePx,
            maxBytes: 1.7 * 1024 * 1024,
          }),
        ),
      );
      setLastPreparedFiles(preparedFiles);
      await submitPreparedFiles(preparedFiles);
    } catch (error) {
      setFeedback({
        kind: "err",
        text:
          error instanceof Error
            ? error.message
            : "Gagal menyiapkan foto jadwal. Silakan coba lagi.",
      });
      setParsing(false);
    }
  }

  async function handleFilesSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedList = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (selectedList.length === 0) return;

    if (selectedList.length > 2) {
      setFeedback({
        kind: "err",
        text: "Pilih maksimal 2 foto saja (misalnya tanggal 1–15 dan 16–31).",
      });
      return;
    }

    const hasExcel = selectedList.some(isExcelScheduleFile);
    if (hasExcel && selectedList.length > 1) {
      setFeedback({
        kind: "err",
        text: "Jika memakai file Excel (.xlsx), cukup unggah 1 file saja.",
      });
      return;
    }

    if (hasExcel) {
      clearStagedPhotos();
      setLastPreparedFiles(selectedList);
      await submitPreparedFiles(selectedList);
      return;
    }

    setFeedback(null);
    try {
      const staged = await Promise.all(
        selectedList.map(async (file, idx) => {
          const dims = await readImageDimensions(file);
          return {
            id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            file,
            previewUrl: URL.createObjectURL(file),
            width: dims.width,
            height: dims.height,
            rotationDeg: 0 as ImageRotationDeg,
          };
        }),
      );
      setStagedPhotos((prev) => {
        for (const item of prev) URL.revokeObjectURL(item.previewUrl);
        return staged;
      });
    } catch (error) {
      setFeedback({
        kind: "err",
        text:
          error instanceof Error
            ? error.message
            : "Gagal membuka pratinjau foto. Silakan pilih ulang.",
      });
    }
  }

  function updateDayEntry(dayNumber: number, updater: (prev: ScheduleDayEntry) => ScheduleDayEntry) {
    setDays((prev) => prev.map((item) => (item.day === dayNumber ? updater(item) : item)));
    setHasUnsavedChanges(true);
  }

  async function handleSaveSchedule() {
    setSaving(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          days,
          legend,
          reportedOffTotal,
          warnings,
          syncHolidays,
          exportPreferences: {
            colorMode,
            showExtraRole,
            format,
          },
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { record: ScheduleMonthRecord };
      };

      if (!response.ok || !body.ok || !body.data) {
        setFeedback({ kind: "err", text: body.message ?? "Belum berhasil menyimpan jadwal." });
        return;
      }

      setDays(body.data.record.days);
      setHasUnsavedChanges(false);
      setFeedback({
        kind: "ok",
        text: body.message ?? "Jadwal berhasil disimpan!",
      });
    } catch {
      setFeedback({ kind: "err", text: "Koneksi lagi bermasalah saat menyimpan." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadPng() {
    const node = exportNodeRef.current;
    if (!node) return;

    setExportingPng(true);
    setFeedback(null);

    try {
      if (typeof document !== "undefined" && "fonts" in document) {
        await document.fonts.ready;
      }

      const dataUrl = await toPng(node, {
        pixelRatio: 2,
        cacheBust: true,
        backgroundColor: "#051336",
      });

      const link = document.createElement("a");
      link.download =
        format === "wallpaper"
          ? `jadwal-dinas-${month}-wallpaper.png`
          : `jadwal-dinas-${month}.png`;
      link.href = dataUrl;
      link.click();

      setFeedback({
        kind: "ok",
        text: "Gambar HD berhasil dibuat dan diunduh!",
      });
    } catch {
      setFeedback({
        kind: "err",
        text: "Gagal membuat gambar HD. Coba muat ulang halaman lalu ulangi lagi.",
      });
    } finally {
      setExportingPng(false);
    }
  }

  function handleDownloadIcs() {
    window.location.href = `/api/schedule/ics?month=${encodeURIComponent(month)}&includeOff=0`;
  }

  return (
    <div className="min-h-dvh bg-[#06112B] text-slate-100">
      {/* Header Ringkas */}
      <header
        className="sticky top-0 z-20 border-b border-white/10 bg-[#051336]/95 backdrop-blur-md"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h1 className="font-display truncate text-lg font-bold tracking-tight text-white sm:text-xl">
              Jadwal Dinas
            </h1>
            <p className="truncate text-xs text-blue-200/80">
              {initialProfile.fullName
                ? `${initialProfile.fullName}${initialProfile.unitName ? ` · ${initialProfile.unitName}` : ""}`
                : "Siap diatur & disimpan"}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1 rounded-xl border border-white/15 bg-white/5 p-1">
            <button
              type="button"
              onClick={() => void handleChangeMonth(-1)}
              disabled={loadingMonth}
              aria-label="Bulan sebelumnya"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-white hover:bg-white/10 disabled:opacity-50"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[126px] text-center text-xs font-bold tracking-wide text-white sm:min-w-[144px] sm:text-sm">
              {loadingMonth ? "Memuat..." : formatMonthLabel(month)}
            </span>
            <button
              type="button"
              onClick={() => void handleChangeMonth(1)}
              disabled={loadingMonth}
              aria-label="Bulan berikutnya"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-white hover:bg-white/10 disabled:opacity-50"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-5 pb-14 sm:px-6">
        {/* Area Unggah Jadwal */}
        <section className="rounded-2xl border border-white/12 bg-white/[0.04] p-4 sm:p-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => void handleFilesSelected(e)}
            className="hidden"
          />
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-white sm:text-base">
                Isi Otomatis dari Foto atau Excel
              </h2>
              <p className="mt-0.5 text-xs text-blue-200/80">
                Bisa 1 foto penuh, 2 foto separuh (tgl 1–15 &amp; 16–31), atau 1 file Excel (.xlsx).
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={parsing}
              className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 text-sm font-bold text-slate-950 shadow-sm transition hover:bg-sky-400 active:scale-[0.99] disabled:opacity-60"
            >
              {parsing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Membaca jadwal...</span>
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  <span>{stagedPhotos.length > 0 ? "Ganti Foto" : "Unggah Foto Jadwal"}</span>
                </>
              )}
            </button>
          </div>

          {/* Pratinjau & Siapkan Foto (Putar Kiri/Kanan 90° sebelum dikirim ke AI) */}
          {stagedPhotos.length > 0 ? (
            <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
              {stagedPhotos.length === 1 &&
              (() => {
                const p = stagedPhotos[0]!;
                const isQuarterTurn = p.rotationDeg === 90 || p.rotationDeg === 270;
                const effectiveW = isQuarterTurn ? p.height : p.width;
                const effectiveH = isQuarterTurn ? p.width : p.height;
                return effectiveH > effectiveW;
              })() ? (
                <div className="flex flex-col gap-2 rounded-xl border border-amber-300/40 bg-amber-400/12 px-3.5 py-2.5 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between">
                  <span>
                    Foto tampak miring/berdiri. Putar dulu agar tulisan mendatar dari kiri ke kanan supaya hasil bacaan akurat.
                  </span>
                  <button
                    type="button"
                    onClick={() => rotateStagedPhoto(stagedPhotos[0]!.id, 90)}
                    className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-amber-300/50 bg-amber-400/20 px-3 text-xs font-bold text-amber-100 hover:bg-amber-400/30"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    <span>Putar 90°</span>
                  </button>
                </div>
              ) : null}

              <div
                className={`grid gap-3 ${
                  stagedPhotos.length === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
                }`}
              >
                {stagedPhotos.map((item, idx) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2.5 rounded-xl border border-white/12 bg-[#051336]/80 p-3"
                  >
                    <div className="flex items-center justify-between text-xs text-blue-200/85">
                      <span className="font-semibold">
                        {stagedPhotos.length === 2 ? `Foto ${idx + 1}` : "Pratinjau Foto Jadwal"}
                      </span>
                      <span className="text-[11px] text-blue-200/65">
                        Rotasi {item.rotationDeg}°
                      </span>
                    </div>

                    <div className="flex h-48 w-full items-center justify-center overflow-hidden rounded-lg border border-white/10 bg-slate-950/60 p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.previewUrl}
                        alt={`Pratinjau foto jadwal ${idx + 1}`}
                        className="max-h-full max-w-full object-contain transition-transform duration-150"
                        style={{
                          transform: `rotate(${item.rotationDeg}deg)`,
                        }}
                      />
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => rotateStagedPhoto(item.id, 270)}
                        disabled={parsing}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Putar Kiri</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => rotateStagedPhoto(item.id, 90)}
                        disabled={parsing}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 text-xs font-semibold text-white hover:bg-white/10 disabled:opacity-50"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        <span>Putar Kanan</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => removeStagedPhoto(item.id)}
                        disabled={parsing}
                        className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Hapus</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleStartReadStagedPhotos()}
                disabled={parsing}
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60"
              >
                {parsing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Sedang membaca foto jadwal...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Mulai Baca Jadwal</span>
                  </>
                )}
              </button>
            </div>
          ) : null}
        </section>

        {/* Feedback Banner */}
        {feedback ? (
          <div
            role="status"
            className={`flex flex-col gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium sm:flex-row sm:items-center sm:justify-between sm:text-sm ${
              feedback.kind === "ok"
                ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-100"
                : "border-rose-400/35 bg-rose-500/15 text-rose-100"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {feedback.kind === "ok" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span className="flex-1">{feedback.text}</span>
            </div>
            {feedback.kind === "err" && lastPreparedFiles.length > 0 ? (
              <button
                type="button"
                onClick={() => void submitPreparedFiles(lastPreparedFiles)}
                disabled={parsing}
                className="inline-flex min-h-[36px] shrink-0 items-center justify-center rounded-lg border border-rose-300/45 bg-rose-500/25 px-3 text-xs font-bold text-white hover:bg-rose-500/35 disabled:opacity-60"
              >
                {parsing ? "Membaca..." : "Coba Baca Lagi"}
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Banner Validasi Silang */}
        {warnings.length > 0 || flaggedDays.length > 0 ? (
          <section className="rounded-2xl border border-amber-300/40 bg-amber-400/12 p-4 text-amber-100">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs font-bold text-amber-200 sm:text-sm">
                  Ada bagian yang perlu dicek sebentar:
                </p>
                {warnings.map((w, idx) => (
                  <p key={idx} className="text-xs leading-relaxed text-amber-100/90">
                    • {w}
                  </p>
                ))}
                {flaggedDays.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-semibold text-amber-200">
                      Ketuk tanggal bertanda kuning:
                    </span>
                    {flaggedDays.map((dayNum) => (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => setSelectedDayNum(dayNum)}
                        className="rounded-lg border border-amber-300/50 bg-amber-400/20 px-2.5 py-1 text-xs font-bold text-amber-100 hover:bg-amber-400/30"
                      >
                        Tgl {dayNum}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}

        {/* Ringkasan Hitungan Shift Real-Time */}
        <section className="grid grid-cols-5 gap-2 sm:gap-3">
          {(
            [
              { code: "P", label: "Pagi", count: counts.P },
              { code: "S", label: "Siang", count: counts.S },
              { code: "M", label: "Malam", count: counts.M },
              { code: "L", label: "Libur", count: counts.L },
              { code: "C", label: "Cuti", count: counts.C },
            ] as const
          ).map((item) => (
            <div
              key={item.code}
              className="rounded-xl border border-white/12 bg-white/[0.04] px-2 py-2.5 text-center"
            >
              <div className="text-[11px] font-semibold text-blue-200/75">{item.label}</div>
              <div className="font-mono-num mt-0.5 text-base font-bold text-white sm:text-lg">
                {item.count}
              </div>
            </div>
          ))}
        </section>

        {(counts.T > 0 || counts.MN > 0) ? (
          <div className="flex flex-wrap gap-2 text-xs text-blue-200/85">
            {counts.T > 0 ? (
              <span className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1">
                Tanggung (T): <strong className="text-white">{counts.T}</strong>
              </span>
            ) : null}
            {counts.MN > 0 ? (
              <span className="rounded-lg border border-white/12 bg-white/5 px-2.5 py-1">
                Malam Khusus (MN): <strong className="text-white">{counts.MN}</strong>
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Kanvas Kalender Interaktif (Tap-to-Fix) */}
        <section className="space-y-2">
          <div className="flex items-center justify-between text-xs text-blue-200/80">
            <span>Ketuk kotak tanggal mana saja untuk mengubah shift</span>
            {hasUnsavedChanges ? (
              <span className="rounded-full bg-amber-400/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                Belum disimpan
              </span>
            ) : null}
          </div>

          <ResponsiveCanvaSchedulePreview
            month={month}
            days={days}
            colorMode={colorMode}
            showExtraRole={showExtraRole}
            format={format}
            selectedDay={selectedDayNum}
            onSelectDay={(entry) => setSelectedDayNum(entry.day)}
            interactive
          />
        </section>

        {/* Panel Kustomisasi & Aksi Ekspor */}
        <section className="rounded-2xl border border-white/12 bg-white/[0.04] p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Mode Warna */}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-blue-200/85">Tampilan Warna</p>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/12 bg-[#051336] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setColorMode("original");
                    setHasUnsavedChanges(true);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                    colorMode === "original"
                      ? "bg-[#0D4B94] text-white shadow-xs"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  Gaya Asli
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColorMode("highlight_off");
                    setHasUnsavedChanges(true);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                    colorMode === "highlight_off"
                      ? "bg-[#0B6E5C] text-white shadow-xs"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  Sorot Libur
                </button>
              </div>
            </div>

            {/* Ukuran Gambar */}
            <div>
              <p className="mb-1.5 text-xs font-semibold text-blue-200/85">Ukuran Gambar</p>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/12 bg-[#051336] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setFormat("landscape");
                    setHasUnsavedChanges(true);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                    format === "landscape"
                      ? "bg-sky-500 text-slate-950"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  Landscape
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormat("wallpaper");
                    setHasUnsavedChanges(true);
                  }}
                  className={`min-h-[38px] rounded-lg text-xs font-bold transition ${
                    format === "wallpaper"
                      ? "bg-sky-500 text-slate-950"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  Wallpaper HP (9:16)
                </button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-200 sm:text-sm">
              <input
                type="checkbox"
                checked={showExtraRole}
                onChange={(e) => {
                  setShowExtraRole(e.target.checked);
                  setHasUnsavedChanges(true);
                }}
                className="h-4 w-4 rounded border-white/30 bg-[#051336] accent-sky-500"
              />
              <span>Tampilkan tugas tambahan (PJ Shift / Code Blue)</span>
            </label>

            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-200 sm:text-sm">
              <input
                type="checkbox"
                checked={syncHolidays}
                onChange={(e) => {
                  setSyncHolidays(e.target.checked);
                  setHasUnsavedChanges(true);
                }}
                className="h-4 w-4 rounded border-white/30 bg-[#051336] accent-emerald-400"
              />
              <span>Sinkronkan hari libur (L/C) ke pengingat absen</span>
            </label>
          </div>

          {/* Tombol Aksi */}
          <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => void handleSaveSchedule()}
              disabled={saving}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-bold text-slate-950 shadow-sm transition hover:bg-emerald-400 active:scale-[0.99] disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? "Menyimpan..." : "Simpan Jadwal"}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              disabled={exportingPng}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/15 active:scale-[0.99] disabled:opacity-60"
            >
              {exportingPng ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ImageDown className="h-4 w-4" />
              )}
              <span>{exportingPng ? "Memproses PNG..." : "Unduh Gambar HD (.png)"}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadIcs}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 text-sm font-bold text-white transition hover:bg-white/15 active:scale-[0.99]"
            >
              <CalendarDays className="h-4 w-4" />
              <span>Simpan ke Kalender (.ics)</span>
            </button>
          </div>
        </section>
      </main>

      {/* Hidden 1:1 Canonical Export Node (bebas transform scale -> 100% HD & anti-gepeng) */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          left: "-99999px",
          top: 0,
          pointerEvents: "none",
          zIndex: -1,
        }}
      >
        <div ref={exportNodeRef}>
          <CanvaScheduleBoard
            month={month}
            days={days}
            colorMode={colorMode}
            showExtraRole={showExtraRole}
            format={format}
            isExporting
            interactive={false}
          />
        </div>
      </div>

      {/* Tap-to-Fix Bottom Sheet / Modal */}
      {selectedDayEntry ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit tanggal ${selectedDayEntry.day}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
          onClick={() => setSelectedDayNum(null)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-white/15 bg-[#0A193D] p-5 text-white shadow-2xl sm:rounded-2xl"
            style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-sky-300">Ubah Shift Tanggal</p>
                <h3 className="font-display text-lg font-bold">
                  {formatDayDetailTitle(selectedDayEntry.dateWib)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayNum(null)}
                aria-label="Tutup editor tanggal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-white hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Grid Pilihan Shift 1-Ketuk */}
            <div className="mt-4 grid grid-cols-4 gap-2">
              {SHIFT_OPTIONS.map((opt) => {
                const active = selectedDayEntry.shift === opt.code;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() =>
                      updateDayEntry(selectedDayEntry.day, (prev) => ({
                        ...prev,
                        shift: opt.code,
                        confidence: "high",
                        hasHandwrittenRevision: false,
                      }))
                    }
                    className={`flex min-h-[56px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 transition ${
                      active
                        ? "border-sky-400 bg-sky-500 text-slate-950"
                        : "border-white/15 bg-white/5 text-white hover:bg-white/10"
                    }`}
                  >
                    <span className="text-base font-extrabold leading-none">{opt.label}</span>
                    <span
                      className={`mt-1 text-[10px] font-semibold ${
                        active ? "text-slate-900" : "text-blue-200/75"
                      }`}
                    >
                      {opt.hint}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Tugas Tambahan */}
            <div className="mt-4 border-t border-white/10 pt-4">
              <p className="mb-2 text-xs font-semibold text-blue-200/85">Tugas Tambahan</p>
              <div className="flex flex-wrap gap-1.5">
                {EXTRA_ROLE_PRESETS.map((preset) => {
                  const isNone = preset.color === "none";
                  const active = isNone
                    ? !selectedDayEntry.extraRole
                    : selectedDayEntry.extraRole === preset.label;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        updateDayEntry(selectedDayEntry.day, (prev) => ({
                          ...prev,
                          extraRole: isNone ? null : preset.label,
                          extraRoleColor: preset.color,
                        }))
                      }
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                        active
                          ? "border-sky-400 bg-sky-500/25 text-white"
                          : "border-white/15 bg-white/5 text-blue-100/85 hover:bg-white/10"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <input
                  type="text"
                  maxLength={40}
                  value={selectedDayEntry.extraRole ?? ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateDayEntry(selectedDayEntry.day, (prev) => ({
                      ...prev,
                      extraRole: val ? val : null,
                      extraRoleColor:
                        val && prev.extraRoleColor === "none" ? "pink" : !val ? "none" : prev.extraRoleColor,
                    }));
                  }}
                  placeholder="Atau ketik tugas singkat..."
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-[#051336] px-3 py-2 text-xs text-white placeholder:text-blue-200/45"
                />
                <div className="flex items-center gap-1">
                  {EXTRA_COLOR_OPTIONS.map((c) => (
                    <button
                      key={c.color}
                      type="button"
                      aria-label={`Warna ${c.label}`}
                      onClick={() =>
                        updateDayEntry(selectedDayEntry.day, (prev) => ({
                          ...prev,
                          extraRoleColor: c.color,
                        }))
                      }
                      className={`h-6 w-6 rounded-full ${c.dotClass} ${
                        selectedDayEntry.extraRoleColor === c.color
                          ? "ring-2 ring-white ring-offset-2 ring-offset-[#0A193D]"
                          : "opacity-65 hover:opacity-100"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              {selectedDayEntry.confidence === "low" || selectedDayEntry.hasHandwrittenRevision ? (
                <button
                  type="button"
                  onClick={() => {
                    updateDayEntry(selectedDayEntry.day, (prev) => ({
                      ...prev,
                      confidence: "high",
                      hasHandwrittenRevision: false,
                    }));
                    setSelectedDayNum(null);
                  }}
                  className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-300/45 bg-amber-400/20 px-3 text-xs font-bold text-amber-100 hover:bg-amber-400/30"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Tandai sudah benar</span>
                </button>
              ) : (
                <div className="flex-1" />
              )}

              <button
                type="button"
                onClick={() => setSelectedDayNum(null)}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-5 text-xs font-bold text-slate-950 hover:bg-sky-400"
              >
                <Check className="h-4 w-4" />
                <span>Selesai</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
