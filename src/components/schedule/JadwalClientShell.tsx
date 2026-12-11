"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ImageDown,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  CanvaScheduleBoard,
  ResponsiveCanvaSchedulePreview,
} from "@/components/schedule/CanvaScheduleCanvas";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  compressScheduleFileForUpload,
  isExcelScheduleFile,
  readImageDimensions,
  type ImageRotationDeg,
} from "@/lib/image-compress";
import { generateScheduleImageBlob } from "@/lib/schedule-export-image";
import {
  DEFAULT_UNIFORM_DAY_COLORS,
  HOSPITAL_UNIFORM_PRESETS,
  UNIFORM_DAY_LABELS,
  areUniformDayColorsDefault,
  formatPrincessScheduleFilename,
  formatPrincessScheduleTitle,
  normalizeHexColor,
  type UniformDayColors,
  type UniformDayKey,
} from "@/lib/schedule-colors";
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

const SHIFT_OPTIONS: Array<{
  code: ShiftCode;
  label: string;
  hint: string;
  pastelClass: string;
}> = [
  { code: "P", label: "P", hint: "Pagi", pastelClass: "bg-[var(--hero-soft)] text-[var(--hero-dark)]" },
  { code: "S", label: "S", hint: "Siang", pastelClass: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]" },
  { code: "M", label: "M", hint: "Malam", pastelClass: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]" },
  { code: "L", label: "L", hint: "Libur", pastelClass: "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]" },
  { code: "C", label: "C", hint: "Cuti", pastelClass: "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]" },
  { code: "T", label: "T", hint: "Tanggung", pastelClass: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]" },
  { code: "MN", label: "MN", hint: "Malam Khusus", pastelClass: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]" },
  { code: "", label: "-", hint: "Kosong", pastelClass: "bg-[var(--bg-canvas)] text-[var(--ink-secondary)]" },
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
  initialExists: boolean;
  initialRecord: ScheduleMonthRecord;
  initialRevision?: number;
  initialProfile: ScheduleProfile;
  initialPartnerBotEnabled: boolean;
}

export function JadwalClientShell({
  initialMonth,
  initialExists,
  initialRecord,
  initialRevision = 0,
  initialProfile,
  initialPartnerBotEnabled,
}: JadwalClientShellProps) {
  const [month, setMonth] = useState(initialMonth);
  const [monthExists, setMonthExists] = useState(initialExists);
  const [serverUpdatedAt, setServerUpdatedAt] = useState(initialRecord.updatedAt);
  const [partnerBotEnabled, setPartnerBotEnabled] = useState(initialPartnerBotEnabled);
  const [togglingBot, setTogglingBot] = useState(false);
  const [days, setDays] = useState<ScheduleDayEntry[]>(initialRecord.days);
  const [legend, setLegend] = useState<ScheduleLegendItem[]>(initialRecord.legend);
  const [reportedOffTotal, setReportedOffTotal] = useState<number | null>(
    initialRecord.reportedOffTotal,
  );
  const [warnings, setWarnings] = useState<string[]>(initialRecord.warnings);
  const [uniformDayColors, setUniformDayColors] = useState<UniformDayColors>(
    initialRecord.uniformDayColors ??
      initialProfile.uniformDayColors ??
      DEFAULT_UNIFORM_DAY_COLORS,
  );
  const [activeHeaderDay, setActiveHeaderDay] = useState<UniformDayKey | null>(null);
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
  const [deleting, setDeleting] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [exportingPng, setExportingPng] = useState(false);
  const [isSendingWa, setIsSendingWa] = useState(false);
  const [selectedDayNum, setSelectedDayNum] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [remoteConflictRecord, setRemoteConflictRecord] = useState<ScheduleMonthRecord | null>(
    null,
  );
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
  const currentRevisionRef = useRef<number>(initialRevision);
  const activeMonthRef = useRef<string>(initialMonth);
  const remoteConflictRevisionRef = useRef<number>(initialRevision);
  const syncInFlightRef = useRef<boolean>(false);

  activeMonthRef.current = month;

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

  useEffect(() => {
    if (!selectedDayEntry && !deleteModalOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedDayNum(null);
        if (!deleting) setDeleteModalOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedDayEntry, deleteModalOpen, deleting]);

  const applyServerRecord = useCallback(
    (rec: ScheduleMonthRecord, existsFlag: boolean, nextRevision?: number) => {
      activeMonthRef.current = rec.month;
      if (typeof nextRevision === "number" && Number.isFinite(nextRevision)) {
        currentRevisionRef.current = Math.max(0, Math.trunc(nextRevision));
      }
      setMonth(rec.month);
      setMonthExists(existsFlag);
      setServerUpdatedAt(rec.updatedAt);
      setDays(rec.days);
      setLegend(rec.legend);
      setReportedOffTotal(rec.reportedOffTotal);
      setWarnings(rec.warnings);
      setUniformDayColors(
        rec.uniformDayColors ?? initialProfile.uniformDayColors ?? DEFAULT_UNIFORM_DAY_COLORS,
      );
      setColorMode(rec.exportPreferences.colorMode);
      setShowExtraRole(rec.exportPreferences.showExtraRole);
      setFormat(rec.exportPreferences.format);
      setHasUnsavedChanges(false);
      setRemoteConflictRecord(null);
    },
    [initialProfile.uniformDayColors],
  );

  const isSyncPaused =
    parsing ||
    saving ||
    exportingPng ||
    isSendingWa ||
    deleting ||
    loadingMonth ||
    selectedDayNum !== null ||
    deleteModalOpen ||
    activeHeaderDay !== null ||
    stagedPhotos.length > 0;

  const checkRemoteUpdates = useCallback(async () => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState !== "visible"
    ) {
      return;
    }
    if (isSyncPaused || syncInFlightRef.current) {
      return;
    }

    const targetMonth = activeMonthRef.current;
    syncInFlightRef.current = true;

    try {
      // Tahap 1: Cek revisi super ringan (?metaOnly=1 -> 1 command Redis GET)
      const metaResponse = await fetch(
        `/api/schedule?month=${encodeURIComponent(targetMonth)}&metaOnly=1`,
        { cache: "no-store" },
      );
      if (!metaResponse.ok || targetMonth !== activeMonthRef.current) return;

      const metaBody = (await metaResponse.json()) as {
        ok: boolean;
        data?: { month: string; revision: number; updatedAtMs: number };
      };
      if (!metaBody.ok || !metaBody.data) return;

      const serverRevision =
        typeof metaBody.data.revision === "number" ? metaBody.data.revision : 0;

      // Tidak ada revisi lebih baru -> hentikan tanpa menarik payload penuh.
      if (serverRevision <= currentRevisionRef.current) {
        return;
      }

      // Tahap 2: Revisi naik -> tarik data jadwal penuh secara mulus di tempat.
      const response = await fetch(`/api/schedule?month=${encodeURIComponent(targetMonth)}`, {
        cache: "no-store",
      });
      if (!response.ok || targetMonth !== activeMonthRef.current) return;

      const body = (await response.json()) as {
        ok: boolean;
        data?: {
          exists: boolean;
          record: ScheduleMonthRecord;
          revision?: number;
          partnerBotEnabled?: boolean;
        };
      };
      if (!body.ok || !body.data) return;

      const resolvedRevision =
        typeof body.data.revision === "number" ? body.data.revision : serverRevision;

      // Anti-stale guard: abaikan respons lama yang revisinya di bawah revisi saat ini.
      if (resolvedRevision < currentRevisionRef.current) {
        return;
      }

      if (typeof body.data.partnerBotEnabled === "boolean" && !togglingBot) {
        setPartnerBotEnabled(body.data.partnerBotEnabled);
      }

      const remoteRec = body.data.record;
      const remoteExists = body.data.exists;
      if (!hasUnsavedChanges) {
        applyServerRecord(remoteRec, remoteExists, resolvedRevision);
      } else {
        remoteConflictRevisionRef.current = resolvedRevision;
        setRemoteConflictRecord(remoteRec);
      }
    } catch {
      // Abaikan gangguan polling sementara
    } finally {
      syncInFlightRef.current = false;
    }
  }, [applyServerRecord, hasUnsavedChanges, isSyncPaused, togglingBot]);

  useEffect(() => {
    if (isSyncPaused) {
      return;
    }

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
        void checkRemoteUpdates();
      }, 12_000);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void checkRemoteUpdates();
        startTimer();
      } else {
        stopTimer();
      }
    };

    const handleWakeUp = () => {
      if (document.visibilityState === "visible") {
        void checkRemoteUpdates();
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
  }, [checkRemoteUpdates, isSyncPaused]);

  const canDeleteMonth = useMemo(
    () =>
      monthExists ||
      days.some((d) => Boolean(d.shift || d.extraRole?.trim() || d.customColor)),
    [days, monthExists],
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
        data?: { exists: boolean; record: ScheduleMonthRecord; revision?: number };
      };
      if (!response.ok || !body.ok || !body.data) {
        setFeedback({ kind: "err", text: body.message ?? "Gagal memuat bulan tersebut." });
        return;
      }

      setActiveHeaderDay(null);
      applyServerRecord(
        body.data.record,
        body.data.exists,
        typeof body.data.revision === "number" ? body.data.revision : 0,
      );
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
        text: "Jadwal beres dibaca! Cek sebentar kotaknya, lalu tekan Simpan Jadwal.",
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
        text: "Pilih maksimal 2 foto aja ya (misalnya tanggal 1-15 dan 16-31).",
      });
      return;
    }

    const hasExcel = selectedList.some(isExcelScheduleFile);
    if (hasExcel && selectedList.length > 1) {
      setFeedback({
        kind: "err",
        text: "Kalau pakai file Excel (.xlsx), cukup unggah 1 file aja ya.",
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
            : "Gagal membuka pratinjau foto. Coba pilih ulang ya.",
      });
    }
  }

  function updateDayEntry(dayNumber: number, updater: (prev: ScheduleDayEntry) => ScheduleDayEntry) {
    setDays((prev) => prev.map((item) => (item.day === dayNumber ? updater(item) : item)));
    setHasUnsavedChanges(true);
  }

  async function handleSaveSchedule(forceOverwrite = false) {
    setSaving(true);
    setFeedback(null);

    const sanitizedDays = days.map((d) => ({
      ...d,
      extraRole: d.extraRole?.trim() || null,
    }));

    try {
      const response = await fetch("/api/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          month,
          days: sanitizedDays,
          legend,
          reportedOffTotal,
          warnings,
          uniformDayColors,
          expectedUpdatedAt: serverUpdatedAt,
          forceOverwrite,
          exportPreferences: {
            colorMode,
            showExtraRole,
            format,
          },
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        error?: string;
        message?: string;
        data?: { record: ScheduleMonthRecord; revision?: number };
      };

      if (response.status === 409 && body.data?.record) {
        if (typeof body.data.revision === "number") {
          remoteConflictRevisionRef.current = body.data.revision;
        }
        setRemoteConflictRecord(body.data.record);
        setFeedback({
          kind: "err",
          text:
            body.message ??
            "Jadwal baru aja diubah di perangkat lain. Pilih muat versi terbaru atau timpa.",
        });
        return;
      }

      if (!response.ok || !body.ok || !body.data) {
        setFeedback({ kind: "err", text: body.message ?? "Belum berhasil menyimpan jadwal." });
        return;
      }

      if (typeof body.data.revision === "number") {
        currentRevisionRef.current = body.data.revision;
      }
      setMonthExists(true);
      setServerUpdatedAt(body.data.record.updatedAt);
      setDays(body.data.record.days);
      setHasUnsavedChanges(false);
      setRemoteConflictRecord(null);
      setFeedback({
        kind: "ok",
        text: body.message ?? "Udah kesimpan!",
      });
    } catch {
      setFeedback({ kind: "err", text: "Koneksi lagi bermasalah saat menyimpan." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSchedule() {
    setDeleting(true);
    setFeedback(null);

    try {
      const response = await fetch(`/api/schedule?month=${encodeURIComponent(month)}`, {
        method: "DELETE",
        cache: "no-store",
      });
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

      setDays((prev) =>
        prev.map((d) => ({
          ...d,
          shift: "",
          extraRole: null,
          extraRoleColor: "none",
          customColor: null,
          confidence: "high",
          hasHandwrittenRevision: false,
          note: null,
        })),
      );
      setLegend([]);
      setReportedOffTotal(null);
      setWarnings([]);
      setMonthExists(false);
      setServerUpdatedAt("");
      setHasUnsavedChanges(false);
      setRemoteConflictRecord(null);
      clearStagedPhotos();
      setLastPreparedFiles([]);
      setSelectedDayNum(null);
      setDeleteModalOpen(false);
      setFeedback({
        kind: "ok",
        text: `Jadwal ${formatMonthLabel(month)} udah dihapus dan dikosongin.`,
      });
    } catch {
      setFeedback({ kind: "err", text: "Koneksi lagi bermasalah saat menghapus jadwal." });
    } finally {
      setDeleting(false);
    }
  }

  async function handleDownloadPng() {
    setExportingPng(true);
    setFeedback(null);

    const canonicalWidth = format === "wallpaper" ? 1080 : 1600;
    const canonicalHeight = format === "wallpaper" ? 1920 : 900;

    try {
      const result = await generateScheduleImageBlob({
        node: exportNodeRef.current,
        width: canonicalWidth,
        height: canonicalHeight,
        maxBytes: 12 * 1024 * 1024,
        fallbackRenderData: {
          month,
          days,
          colorMode,
          showExtraRole,
          format,
          uniformDayColors,
        },
      });

      const objectUrl = URL.createObjectURL(result.blob);
      try {
        const link = document.createElement("a");
        link.download = formatPrincessScheduleFilename(month, result.fileExtension);
        link.href = objectUrl;
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      }

      setFeedback({
        kind: "ok",
        text: "Gambar HD beres dibuat dan langsung terunduh!",
      });
    } catch (err) {
      console.error("[Schedule Download PNG]", err);
      setFeedback({
        kind: "err",
        text: "Gagal membuat gambar HD. Coba muat ulang halaman lalu ulangi lagi.",
      });
    } finally {
      setExportingPng(false);
    }
  }

  async function handleSendToWhatsApp() {
    setIsSendingWa(true);
    setFeedback(null);

    const canonicalWidth = format === "wallpaper" ? 1080 : 1600;
    const canonicalHeight = format === "wallpaper" ? 1920 : 900;

    let rendered: Awaited<ReturnType<typeof generateScheduleImageBlob>>;
    try {
      rendered = await generateScheduleImageBlob({
        node: exportNodeRef.current,
        width: canonicalWidth,
        height: canonicalHeight,
        maxBytes: 3.8 * 1024 * 1024,
        fallbackRenderData: {
          month,
          days,
          colorMode,
          showExtraRole,
          format,
          uniformDayColors,
        },
      });
    } catch (err) {
      console.error("[Schedule Send WA] Render lokal gagal:", err);
      setFeedback({
        kind: "err",
        text: "Gagal merender gambar jadwal di browser. Coba muat ulang halaman lalu coba lagi.",
      });
      setIsSendingWa(false);
      return;
    }

    try {
      const scheduleTitle = formatPrincessScheduleTitle(month);
      const formData = new FormData();
      formData.append(
        "image",
        rendered.blob,
        formatPrincessScheduleFilename(month, rendered.fileExtension),
      );
      formData.append("caption", scheduleTitle);
      formData.append("month", month);

      const response = await fetch("/api/schedule/send-whatsapp", {
        method: "POST",
        body: formData,
      });

      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !body?.ok) {
        setFeedback({
          kind: "err",
          text: body?.message ?? "Gagal mengirim gambar jadwal ke WhatsApp.",
        });
        return;
      }

      setFeedback({
        kind: "ok",
        text: body.message ?? "Gambar jadwal udah terkirim ke WhatsApp!",
      });
    } catch (err) {
      console.error("[Schedule Send WA] Request ke server gagal:", err);
      setFeedback({
        kind: "err",
        text: "Gagal menghubungi server saat mengirim gambar ke WhatsApp.",
      });
    } finally {
      setIsSendingWa(false);
    }
  }

  async function handleTogglePartnerBot() {
    const nextEnabled = !partnerBotEnabled;
    setTogglingBot(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/whatsapp/bot-toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const body = (await response.json().catch(() => null)) as {
        ok?: boolean;
        partnerBotEnabled?: boolean;
        message?: string;
      } | null;

      if (!response.ok || !body?.ok) {
        setFeedback({
          kind: "err",
          text: body?.message ?? "Gagal mengubah status auto-reply bot.",
        });
        return;
      }

      setPartnerBotEnabled(Boolean(body.partnerBotEnabled));
      setFeedback({
        kind: "ok",
        text: body.partnerBotEnabled
          ? "Auto-reply chat bot WA udah aktif lagi!"
          : "Auto-reply chat bot WA dijeda sementara.",
      });
    } catch {
      setFeedback({
        kind: "err",
        text: "Koneksi bermasalah saat mengubah status bot.",
      });
    } finally {
      setTogglingBot(false);
    }
  }

  function handleDownloadIcs() {
    window.location.href = `/api/schedule/ics?month=${encodeURIComponent(month)}&includeOff=0`;
  }

  return (
    <div className="min-h-dvh overflow-x-hidden text-[var(--ink-primary)]">
      {/* Sticky Stationery Header */}
      <header
        className="sticky top-0 z-20 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)]"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="mx-auto flex max-w-[1040px] items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial sm:gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)] sm:h-10 sm:w-10">
              <CalendarDays className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={2} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display truncate text-sm font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-lg">
                Jadwal Dinas
              </h1>
              <p className="truncate text-[11px] font-medium text-[var(--ink-secondary)] sm:text-xs">
                {initialProfile.fullName
                  ? `${initialProfile.fullName}${initialProfile.unitName ? ` · ${initialProfile.unitName}` : ""}`
                  : "Siap diatur & disimpan"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="flex shrink-0 items-center gap-0.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-0.5 sm:gap-1">
              <button
                type="button"
                onClick={() => void handleChangeMonth(-1)}
                disabled={loadingMonth}
                aria-label="Bulan sebelumnya"
                className="tactile-squish inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)] disabled:opacity-50 sm:h-9 sm:w-9"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
              <span className="font-mono-num min-w-[82px] px-1 text-center text-[11px] font-extrabold text-[var(--ink-primary)] sm:min-w-[138px] sm:text-sm">
                {loadingMonth ? "Memuat..." : formatMonthLabel(month)}
              </span>
              <button
                type="button"
                onClick={() => void handleChangeMonth(1)}
                disabled={loadingMonth}
                aria-label="Bulan berikutnya"
                className="tactile-squish inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--surface-white)] disabled:opacity-50 sm:h-9 sm:w-9"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1040px] flex-col gap-4 px-4 py-5 pb-16 sm:px-6">
        {/* Area Unggah Jadwal dengan Dropzone Putus-Putus */}
        <section className="stationery-card overflow-hidden">
          <div className="candy-stripe-ribbon" aria-hidden="true" />
          <div className="p-4 sm:p-5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => void handleFilesSelected(e)}
              className="hidden"
            />
            <div className="stationery-dashed-box flex flex-col items-center justify-between gap-4 p-4 text-center sm:flex-row sm:p-5 sm:text-left">
              <div className="flex flex-col items-center gap-3 sm:flex-row">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--hero)]">
                  {parsing ? (
                    <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Upload className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                  )}
                </div>
                <div>
                  <h2 className="font-display text-sm font-extrabold text-[var(--ink-primary)] sm:text-base">
                    {parsing
                      ? "Bentar ya, lagi baca jadwalmu..."
                      : "Unggah foto jadwal dulu yuk"}
                  </h2>
                  <p className="mt-0.5 text-xs font-medium text-[var(--ink-secondary)]">
                    {parsing
                      ? "Lagi nyocokin nama dan shift per tanggal dari foto yang kamu kirim."
                      : "Bisa 1 foto penuh, 2 foto separuh (tgl 1-15 & 16-31), atau 1 file Excel (.xlsx)."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing}
                className="btn-hero inline-flex min-h-[46px] w-full shrink-0 items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold disabled:opacity-60 sm:w-auto"
              >
                {parsing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                    <span>Membaca jadwal...</span>
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span>{stagedPhotos.length > 0 ? "Ganti Foto" : "Pilih Foto / Excel"}</span>
                  </>
                )}
              </button>
            </div>

            {/* Pratinjau & Putar Foto sebelum dikirim */}
            {stagedPhotos.length > 0 ? (
              <div className="mt-4 space-y-3 border-t-2 border-[var(--border-ink)] pt-4">
                {stagedPhotos.length === 1 &&
                (() => {
                  const p = stagedPhotos[0]!;
                  const isQuarterTurn = p.rotationDeg === 90 || p.rotationDeg === 270;
                  const effectiveW = isQuarterTurn ? p.height : p.width;
                  const effectiveH = isQuarterTurn ? p.width : p.height;
                  return effectiveH > effectiveW;
                })() ? (
                  <div className="flex flex-col gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-3.5 py-2.5 text-xs font-bold text-[var(--pastel-amber-fg)] sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      Foto kelihatan miring/berdiri nih. Putar dulu biar tulisan mendatar kiri ke kanan supaya akurat dibaca.
                    </span>
                    <button
                      type="button"
                      onClick={() => rotateStagedPhoto(stagedPhotos[0]!.id, 90)}
                      className="btn-secondary inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-extrabold"
                    >
                      <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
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
                      className="flex flex-col gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-3"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-extrabold text-[var(--ink-primary)]">
                          {stagedPhotos.length === 2 ? `Foto ${idx + 1}` : "Pratinjau Foto Jadwal"}
                        </span>
                        <span className="font-mono-num rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2 py-0.5 text-[11px] font-bold text-[var(--ink-secondary)]">
                          Rotasi {item.rotationDeg}°
                        </span>
                      </div>

                      <div className="flex h-48 w-full items-center justify-center overflow-hidden rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] p-2">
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
                          className="btn-secondary inline-flex min-h-[42px] items-center justify-center gap-1 rounded-full px-2 text-xs font-bold disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                          <span>Putar Kiri</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => rotateStagedPhoto(item.id, 90)}
                          disabled={parsing}
                          className="btn-secondary inline-flex min-h-[42px] items-center justify-center gap-1 rounded-full px-2 text-xs font-bold disabled:opacity-50"
                        >
                          <RotateCw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                          <span>Putar Kanan</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => removeStagedPhoto(item.id)}
                          disabled={parsing}
                          className="btn-danger-pill inline-flex min-h-[42px] items-center justify-center gap-1 rounded-full px-2 text-xs font-bold disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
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
                  className="btn-hero inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold disabled:opacity-60"
                >
                  {parsing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                      <span>Lagi baca foto jadwalmu...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                      <span>Mulai Baca Jadwal</span>
                    </>
                  )}
                </button>
              </div>
            ) : null}
          </div>
        </section>

        {/* Feedback Banner */}
        {feedback ? (
          <div
            role="status"
            className={`flex flex-col gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] px-4 py-3 text-xs font-bold sm:flex-row sm:items-center sm:justify-between sm:text-sm ${
              feedback.kind === "ok"
                ? "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
                : "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {feedback.kind === "ok" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              )}
              <span className="flex-1">{feedback.text}</span>
            </div>
            {feedback.kind === "err" && lastPreparedFiles.length > 0 ? (
              <button
                type="button"
                onClick={() => void submitPreparedFiles(lastPreparedFiles)}
                disabled={parsing}
                className="btn-secondary inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-full px-4 text-xs font-extrabold disabled:opacity-60"
              >
                {parsing ? "Membaca..." : "Coba Baca Lagi"}
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Banner Validasi Silang */}
        {warnings.length > 0 || flaggedDays.length > 0 ? (
          <section className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] p-4 text-[var(--pastel-amber-fg)]">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs font-extrabold sm:text-sm">
                  Ada bagian yang perlu dicek sebentar:
                </p>
                {warnings.map((w, idx) => (
                  <p key={idx} className="text-xs font-semibold leading-relaxed">
                    • {w}
                  </p>
                ))}
                {flaggedDays.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-xs font-extrabold">
                      Ketuk tanggal bertanda kuning:
                    </span>
                    {flaggedDays.map((dayNum) => (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => setSelectedDayNum(dayNum)}
                        className="tactile-squish rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-3 py-1 text-xs font-extrabold text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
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

        {/* Ringkasan Hitungan Shift Pastel Real-Time */}
        <section className="grid grid-cols-5 gap-1.5 sm:gap-3">
          {(
            [
              { code: "P", label: "Pagi", count: counts.P, cls: "bg-[var(--hero-soft)] text-[var(--hero-dark)]" },
              { code: "S", label: "Siang", count: counts.S, cls: "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]" },
              { code: "M", label: "Malam", count: counts.M, cls: "bg-[var(--pastel-purple-bg)] text-[var(--pastel-purple-fg)]" },
              { code: "L", label: "Libur", count: counts.L, cls: "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]" },
              { code: "C", label: "Cuti", count: counts.C, cls: "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]" },
            ] as const
          ).map((item) => (
            <div
              key={item.code}
              className={`min-w-0 rounded-2xl border-2 border-[var(--border-ink)] px-1 py-2 text-center sm:px-2 sm:py-2.5 ${item.cls}`}
            >
              <div className="truncate text-[10px] font-bold sm:text-[11px]">{item.label}</div>
              <div className="font-mono-num mt-0.5 text-base font-extrabold sm:text-xl">
                {item.count}
              </div>
            </div>
          ))}
        </section>

        {(counts.T > 0 || counts.MN > 0) ? (
          <div className="flex flex-wrap gap-2 text-xs font-bold">
            {counts.T > 0 ? (
              <span className="rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-3 py-1 text-[var(--pastel-amber-fg)]">
                Tanggung (T): <strong className="font-mono-num">{counts.T}</strong>
              </span>
            ) : null}
            {counts.MN > 0 ? (
              <span className="rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-purple-bg)] px-3 py-1 text-[var(--pastel-purple-fg)]">
                Malam Khusus (MN): <strong className="font-mono-num">{counts.MN}</strong>
              </span>
            ) : null}
          </div>
        ) : null}

        {/* Banner Sinkronisasi / Konflik Antar Perangkat */}
        {remoteConflictRecord ? (
          <section
            role="status"
            className="flex flex-col gap-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] p-4 text-[var(--ink-primary)] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-[var(--hero-dark)]" strokeWidth={2.2} aria-hidden="true" />
              <div className="text-xs leading-relaxed sm:text-sm">
                <p className="font-extrabold">
                  Jadwal baru aja diperbarui di perangkat lain.
                </p>
                <p className="font-medium text-[var(--ink-secondary)]">
                  Pilih muat versi terbaru biar nggak nimpa editan di HP lain, atau pakai versimu.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  applyServerRecord(
                    remoteConflictRecord,
                    true,
                    remoteConflictRevisionRef.current,
                  );
                  setFeedback({ kind: "ok", text: "Versi jadwal terbaru udah dimuat." });
                }}
                className="btn-hero min-h-[42px] rounded-full px-4 text-xs font-extrabold"
              >
                Muat Terbaru
              </button>
              <button
                type="button"
                onClick={() => void handleSaveSchedule(true)}
                disabled={saving}
                className="btn-secondary min-h-[42px] rounded-full px-4 text-xs font-bold disabled:opacity-60"
              >
                {saving ? "Menyimpan..." : "Pakai Versi Saya"}
              </button>
            </div>
          </section>
        ) : null}

        {/* Kanvas Kalender Interaktif (Tap-to-Fix) */}
        <section className="stationery-card space-y-2.5 p-3.5 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--ink-secondary)]">
              Ketuk kotak tanggal mana aja buat ubah shift atau warna seragam
            </span>
            {hasUnsavedChanges ? (
              <span className="rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-3 py-0.5 text-[11px] font-extrabold text-[var(--pastel-amber-fg)]">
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
            uniformDayColors={uniformDayColors}
            selectedDay={selectedDayNum}
            activeHeaderDay={activeHeaderDay}
            onSelectDay={(entry) => setSelectedDayNum(entry.day)}
            onSelectHeaderDay={(dayKey) =>
              setActiveHeaderDay((prev) => (prev === dayKey ? null : dayKey))
            }
            interactive
          />
        </section>

        {/* Panel Kustomisasi & Aksi Ekspor */}
        <section className="stationery-card space-y-4 p-4 sm:p-6">
          {/* Baris 1: Tampilan Warna & Ukuran Gambar */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <p className="mb-1.5 text-xs font-extrabold text-[var(--ink-primary)]">Tampilan Warna</p>
              <div className="grid grid-cols-2 gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setColorMode("original");
                    setHasUnsavedChanges(true);
                  }}
                  className={`tactile-squish min-h-[40px] rounded-full text-xs font-extrabold ${
                    colorMode === "original"
                      ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                      : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  Warna Seragam
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setColorMode("highlight_off");
                    setHasUnsavedChanges(true);
                  }}
                  className={`tactile-squish min-h-[40px] rounded-full text-xs font-extrabold ${
                    colorMode === "highlight_off"
                      ? "border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
                      : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  Sorot Libur
                </button>
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-extrabold text-[var(--ink-primary)]">Ukuran Gambar</p>
              <div className="grid grid-cols-2 gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setFormat("landscape");
                    setHasUnsavedChanges(true);
                  }}
                  className={`tactile-squish min-h-[40px] rounded-full text-xs font-extrabold ${
                    format === "landscape"
                      ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                      : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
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
                  className={`tactile-squish min-h-[40px] rounded-full text-xs font-extrabold ${
                    format === "wallpaper"
                      ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                      : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  Wallpaper HP (9:16)
                </button>
              </div>
            </div>
          </div>

          {/* Baris 2: Warna Seragam per Hari */}
          <div className="space-y-2.5 border-t-2 border-[var(--border-ink)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-[var(--ink-primary)]">Warna Seragam per Hari</p>
              {!areUniformDayColorsDefault(uniformDayColors) ? (
                <button
                  type="button"
                  onClick={() => {
                    setUniformDayColors({ ...DEFAULT_UNIFORM_DAY_COLORS });
                    setHasUnsavedChanges(true);
                  }}
                  className="text-xs font-bold text-[var(--hero-dark)] hover:underline"
                >
                  Reset Warna Default
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-7 gap-1 sm:gap-2">
              {UNIFORM_DAY_LABELS.map((item) => {
                const active = activeHeaderDay === item.key;
                const hex = normalizeHexColor(
                  uniformDayColors[item.key],
                  DEFAULT_UNIFORM_DAY_COLORS[item.key],
                );
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() =>
                      setActiveHeaderDay((prev) => (prev === item.key ? null : item.key))
                    }
                    className={`tactile-squish flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl border-2 border-[var(--border-ink)] px-0.5 py-2 sm:gap-1.5 sm:px-1 ${
                      active
                        ? "bg-[var(--hero-soft)] text-[var(--hero-dark)]"
                        : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 rounded-full border-2 border-[var(--border-ink)] sm:h-5 sm:w-5"
                      style={{ backgroundColor: hex }}
                    />
                    <span className="truncate text-[10px] font-extrabold sm:text-[11px]">{item.short}</span>
                  </button>
                );
              })}
            </div>

            {activeHeaderDay !== null ? (
              <div className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                    Seragam Hari{" "}
                    {UNIFORM_DAY_LABELS.find((d) => d.key === activeHeaderDay)?.full ?? ""}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const chosenHex = uniformDayColors[activeHeaderDay];
                        setUniformDayColors({
                          "0": chosenHex,
                          "1": chosenHex,
                          "2": chosenHex,
                          "3": chosenHex,
                          "4": chosenHex,
                          "5": chosenHex,
                          "6": chosenHex,
                        });
                        setHasUnsavedChanges(true);
                      }}
                      className="btn-secondary rounded-full px-3 py-1 text-[11px] font-bold"
                    >
                      Terapkan ke Semua Hari
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveHeaderDay(null)}
                      aria-label="Tutup pemilih warna hari"
                      className="tactile-squish inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {HOSPITAL_UNIFORM_PRESETS.map((preset) => {
                    const isSelected =
                      normalizeHexColor(uniformDayColors[activeHeaderDay]) ===
                      normalizeHexColor(preset.hex);
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        title={preset.name}
                        aria-label={`${preset.name} (${preset.hex})`}
                        onClick={() => {
                          setUniformDayColors((prev) => ({
                            ...prev,
                            [activeHeaderDay]: preset.hex,
                          }));
                          setHasUnsavedChanges(true);
                        }}
                        className={`tactile-squish h-9 w-9 rounded-full border-2 border-[var(--border-ink)] ${
                          isSelected ? "scale-110 ring-2 ring-[var(--hero)] ring-offset-2 ring-offset-[var(--surface-white)]" : ""
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      />
                    );
                  })}

                  <label className="btn-secondary relative inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-bold">
                    <span
                      className="h-4 w-4 rounded-full border-2 border-[var(--border-ink)]"
                      style={{ backgroundColor: uniformDayColors[activeHeaderDay] }}
                    />
                    <span>Warna Lain</span>
                    <input
                      type="color"
                      value={normalizeHexColor(uniformDayColors[activeHeaderDay])}
                      onChange={(e) => {
                        const nextHex = e.target.value.toUpperCase();
                        setUniformDayColors((prev) => ({
                          ...prev,
                          [activeHeaderDay]: nextHex,
                        }));
                        setHasUnsavedChanges(true);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            ) : null}
          </div>

          {/* Baris 3: Opsi Tambahan */}
          <div className="flex flex-col gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="inline-flex items-center gap-2.5 text-xs font-bold text-[var(--ink-primary)] sm:text-sm">
              <input
                type="checkbox"
                checked={showExtraRole}
                onChange={(e) => {
                  setShowExtraRole(e.target.checked);
                  setHasUnsavedChanges(true);
                }}
                className="h-4 w-4 accent-[var(--hero)]"
              />
              <span>Tampilkan tugas tambahan (PJ Shift / Code Blue)</span>
            </label>
            <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
              Ketuk kotak tanggal buat ubah shift &amp; warna khusus
            </span>
          </div>

          {/* Baris 3B: Toggle Auto-Reply Chat Bot WA */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--ink-primary)] sm:text-sm">
                Auto-Reply Chat Bot WA
              </p>
              <p className="mt-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                {partnerBotEnabled
                  ? "Aktif (balas perintah jadwal & absen otomatis)"
                  : "Dijeda (chat biasa nggak bakal memicu bot)"}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={partnerBotEnabled}
              aria-label="Toggle Auto-Reply Chat Bot WA"
              disabled={togglingBot}
              onClick={() => void handleTogglePartnerBot()}
              className={`tactile-squish relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-[var(--border-ink)] transition-colors disabled:opacity-60 ${
                partnerBotEnabled ? "bg-[var(--hero)]" : "bg-[var(--border-dashed)]"
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full border-2 border-[var(--border-ink)] bg-white transition-transform ${
                  partnerBotEnabled ? "translate-x-7" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {/* Baris 4: Aksi Utama (2 kolom) + Aksi Ekspor & Kelola (3 kolom) */}
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void handleSaveSchedule(false)}
                disabled={saving || isSendingWa}
                className="btn-hero inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-4 text-sm font-extrabold disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{saving ? "Menyimpan..." : "Simpan Jadwal"}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleSendToWhatsApp()}
                disabled={isSendingWa || exportingPng || saving}
                className="btn-success-pill inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-4 text-sm font-extrabold disabled:opacity-60"
              >
                {isSendingWa ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Send className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{isSendingWa ? "Mengirim ke WhatsApp..." : "Kirim ke WhatsApp"}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => void handleDownloadPng()}
                disabled={exportingPng || isSendingWa}
                className="btn-secondary inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full px-3 text-xs font-extrabold disabled:opacity-60 sm:text-sm"
              >
                {exportingPng ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ImageDown className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{exportingPng ? "Memproses PNG..." : "Unduh Gambar (.png)"}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadIcs}
                className="btn-secondary inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full px-3 text-xs font-extrabold sm:text-sm"
              >
                <CalendarDays className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                <span>Simpan Kalender (.ics)</span>
              </button>

              <button
                type="button"
                onClick={() => setDeleteModalOpen(true)}
                disabled={!canDeleteMonth || deleting || isSendingWa}
                className="btn-danger-pill inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full px-3 text-xs font-extrabold disabled:opacity-40 sm:text-sm"
              >
                <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                <span>Hapus Jadwal</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Hidden 1:1 Canonical Export Node (TIDAK DIUBAH — menjaga 100% kompatibilitas Export PNG) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-0 -left-[10000px] select-none"
      >
        <div
          ref={exportNodeRef}
          style={{
            width: format === "wallpaper" ? "1080px" : "1600px",
            height: format === "wallpaper" ? "1920px" : "900px",
          }}
        >
          <CanvaScheduleBoard
            month={month}
            days={days}
            colorMode={colorMode}
            showExtraRole={showExtraRole}
            format={format}
            uniformDayColors={uniformDayColors}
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
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
          onClick={() => setSelectedDayNum(null)}
        >
          <div
            className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)] sm:rounded-[24px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
              <div>
                <p className="text-xs font-extrabold text-[var(--hero)]">Ubah Shift Tanggal</p>
                <h3 className="font-display text-lg font-extrabold text-[var(--ink-primary)]">
                  {formatDayDetailTitle(selectedDayEntry.dateWib)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDayNum(null)}
                aria-label="Tutup editor tanggal"
                className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div
              className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-5"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            >
              {/* Grid Pilihan Shift 1-Ketuk */}
              <div className="grid grid-cols-4 gap-2">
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
                      className={`tactile-squish flex min-h-[58px] flex-col items-center justify-center rounded-2xl border-2 border-[var(--border-ink)] px-2 py-1.5 ${
                        active
                          ? "bg-[var(--hero)] text-white ring-2 ring-[var(--hero)] ring-offset-1 ring-offset-[var(--surface-white)]"
                          : `${opt.pastelClass} hover:opacity-90`
                      }`}
                    >
                      <span className="text-base font-extrabold leading-none">{opt.label}</span>
                      <span className={`mt-1 text-[10px] font-bold ${active ? "text-white/95" : ""}`}>
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Tugas Tambahan */}
              <div className="mt-4 border-t-2 border-[var(--border-ink)] pt-4">
                <p className="mb-2 text-xs font-extrabold text-[var(--ink-primary)]">Tugas Tambahan</p>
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
                        onClick={() => {
                          updateDayEntry(selectedDayEntry.day, (prev) => ({
                            ...prev,
                            extraRole: isNone ? null : preset.label,
                            extraRoleColor: preset.color,
                          }));
                          if (!isNone) {
                            setShowExtraRole(true);
                          }
                        }}
                        className={`tactile-squish min-h-[38px] rounded-full border-2 border-[var(--border-ink)] px-3 text-xs font-bold ${
                          active
                            ? "bg-[var(--hero)] text-white"
                            : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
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
                          val.trim().length === 0 ? "none" : prev.extraRoleColor,
                      }));
                      if (val.trim().length > 0) {
                        setShowExtraRole(true);
                      }
                    }}
                    placeholder="Atau ketik tugas singkat..."
                    className="stationery-input min-h-[42px] min-w-0 flex-1 px-3 text-xs font-medium"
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
                        className={`tactile-squish h-7 w-7 rounded-full border-2 border-[var(--border-ink)] ${c.dotClass} ${
                          selectedDayEntry.extraRoleColor === c.color
                            ? "scale-110 ring-2 ring-[var(--hero)] ring-offset-1 ring-offset-[var(--surface-white)]"
                            : "opacity-75 hover:opacity-100"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Warna Seragam Tanggal Ini */}
              <div className="mt-4 border-t-2 border-[var(--border-ink)] pt-4">
                {(() => {
                  const [y, m, d] = selectedDayEntry.dateWib.split("-").map(Number);
                  const dow = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1)).getUTCDay();
                  const dayKey = String(dow) as UniformDayKey;
                  const dayFullName = INDONESIAN_DAYS_FULL[dow] ?? "";
                  const defaultDayHex = normalizeHexColor(
                    uniformDayColors[dayKey],
                    DEFAULT_UNIFORM_DAY_COLORS[dayKey],
                  );
                  const isFollowingDay = !selectedDayEntry.customColor;

                  return (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-extrabold text-[var(--ink-primary)]">
                          Warna Seragam Tanggal Ini
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            updateDayEntry(selectedDayEntry.day, (prev) => ({
                              ...prev,
                              customColor: null,
                            }))
                          }
                          className={`tactile-squish inline-flex min-h-[34px] items-center gap-1.5 rounded-full border-2 border-[var(--border-ink)] px-3 py-1 text-[11px] font-bold ${
                            isFollowingDay
                              ? "bg-[var(--hero-soft)] text-[var(--hero-dark)]"
                              : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                          }`}
                        >
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-[var(--border-ink)]"
                            style={{ backgroundColor: defaultDayHex }}
                          />
                          <span>Ikuti warna {dayFullName}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {HOSPITAL_UNIFORM_PRESETS.map((preset) => {
                          const isSelected =
                            selectedDayEntry.customColor !== null &&
                            selectedDayEntry.customColor !== undefined &&
                            normalizeHexColor(selectedDayEntry.customColor) ===
                              normalizeHexColor(preset.hex);
                          return (
                            <button
                              key={preset.hex}
                              type="button"
                              title={preset.name}
                              aria-label={`${preset.name} (${preset.hex})`}
                              onClick={() =>
                                updateDayEntry(selectedDayEntry.day, (prev) => ({
                                  ...prev,
                                  customColor: preset.hex,
                                }))
                              }
                              className={`tactile-squish h-8 w-8 rounded-full border-2 border-[var(--border-ink)] ${
                                isSelected ? "scale-110 ring-2 ring-[var(--hero)] ring-offset-1 ring-offset-[var(--surface-white)]" : ""
                              }`}
                              style={{ backgroundColor: preset.hex }}
                            />
                          );
                        })}

                        <label className="btn-secondary relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-bold">
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-[var(--border-ink)]"
                            style={{
                              backgroundColor: selectedDayEntry.customColor ?? defaultDayHex,
                            }}
                          />
                          <span>Warna Lain</span>
                          <input
                            type="color"
                            value={normalizeHexColor(
                              selectedDayEntry.customColor ?? defaultDayHex,
                            )}
                            onChange={(e) => {
                              const nextHex = e.target.value.toUpperCase();
                              updateDayEntry(selectedDayEntry.day, (prev) => ({
                                ...prev,
                                customColor: nextHex,
                              }));
                            }}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>
                  );
                })()}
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
                    className="btn-warning-pill inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-extrabold"
                  >
                    <Check className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                    <span>Tandai sudah benar</span>
                  </button>
                ) : (
                  <div className="flex-1" />
                )}

                <button
                  type="button"
                  onClick={() => setSelectedDayNum(null)}
                  className="btn-hero inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-6 text-xs font-extrabold"
                >
                  <Check className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  <span>Selesai</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Modal Konfirmasi Hapus Jadwal */}
      {deleteModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Hapus Jadwal Bulan Ini?"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
          onClick={() => (!deleting ? setDeleteModalOpen(false) : undefined)}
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
                disabled={deleting}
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
                <strong className="text-[var(--ink-primary)]">{formatMonthLabel(month)}</strong> bakal dihapus
                dan dikosongin. Warna seragam harian tetap aman tersimpan.
              </p>
              <div className="mt-5 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  disabled={deleting}
                  className="btn-secondary min-h-[44px] rounded-full px-3 text-xs font-bold disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteSchedule()}
                  disabled={deleting}
                  className="btn-danger-pill inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-extrabold disabled:opacity-60"
                >
                  {deleting ? <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} /> : null}
                  <span>{deleting ? "Menghapus..." : "Ya, Hapus"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
