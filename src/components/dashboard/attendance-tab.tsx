"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  BellOff,
  Calendar,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Mail,
  MessageCircle,
  Pause,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ActivityLogsCard } from "@/components/dashboard/activity-logs-card";
import { AttendanceCalendarCard } from "@/components/dashboard/attendance-calendar-card";
import { BotSettingsCard } from "@/components/dashboard/bot-settings-card";
import { CustomMessageCard } from "@/components/dashboard/custom-message-card";
import {
  ManualTriggerModal,
  type WaGatewayHealthState,
} from "@/components/dashboard/manual-trigger-modal";
import { OffDaysCard } from "@/components/dashboard/off-days-card";
import type { LiveConnectionState } from "@/hooks/useLiveDashboardStatus";
import {
  formatHmTimeWibLabel,
  formatIsoToWibTime,
  getCurrentWibMinutes,
  hmTimeToMinutes,
} from "@/lib/timezone";
import type {
  ActiveRecipientConfig,
  BotHealthSummary,
  DashboardStatusData,
  TimelineStageStatus,
} from "@/lib/types";

interface AttendanceTabProps {
  data: DashboardStatusData;
  connectionState: LiveConnectionState;
  onRefresh: () => Promise<void>;
  onRecipientUpdated: (next: ActiveRecipientConfig) => Promise<void>;
  onOpenSecurityModal?: () => void;
}

interface WhatsAppDiagnosticsInfo {
  configured: boolean;
  ok: boolean;
  paused?: boolean;
  outboundEnabled?: boolean;
  healthState?: WaGatewayHealthState;
  status: "connected" | "paused" | "pairing" | "disconnected" | "unconfigured" | "error";
  label: string;
  detail: string;
  uptimeSec: number | null;
  memoryMb: number | null;
  lastError: string | null;
}

interface UnifiedDiagnosticsData {
  botHealth?: BotHealthSummary;
  whatsapp: WhatsAppDiagnosticsInfo;
  smtp: { ok: boolean; latencyMs: number; detail: string };
  redis: { ok: boolean; latencyMs: number | null; detail: string };
}

function resolveWaHealthState(
  info: WhatsAppDiagnosticsInfo | null,
): WaGatewayHealthState | null {
  if (!info) return null;
  if (info.healthState) return info.healthState;
  if (info.paused || info.status === "paused" || info.outboundEnabled === false) {
    return "paused";
  }
  return info.ok ? "ok" : "error";
}

const TIMELINE_META: Record<
  TimelineStageStatus,
  { label: string; className: string }
> = {
  sent: {
    label: "Terkirim",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]",
  },
  waiting: {
    label: "Menunggu",
    className:
      "border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]",
  },
  missed: {
    label: "Terlewat",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]",
  },
  cancelled: {
    label: "Dibatalkan",
    className:
      "border-[var(--border-dashed)] bg-[var(--surface-white)] text-[var(--ink-secondary)]",
  },
  paused: {
    label: "Dijeda",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
  },
  off_day: {
    label: "Libur",
    className:
      "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]",
  },
  disabled: {
    label: "Nonaktif",
    className:
      "border-[var(--border-dashed)] bg-[var(--surface-muted)] text-[var(--ink-secondary)]",
  },
};

export function AttendanceTab({
  data,
  connectionState,
  onRefresh,
  onRecipientUpdated,
  onOpenSecurityModal,
}: AttendanceTabProps) {
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [clearSentLocks, setClearSentLocks] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmingManual, setConfirmingManual] = useState(false);
  const [quickOffBusy, setQuickOffBusy] = useState<"today" | "tomorrow" | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [pauseDraft, setPauseDraft] = useState(data.pauseConfig.paused);
  const [pauseNote, setPauseNote] = useState(data.pauseConfig.note ?? "");
  const [pauseNoteDirty, setPauseNoteDirty] = useState(false);
  const [savingPause, setSavingPause] = useState(false);
  const [pauseNoteExpanded, setPauseNoteExpanded] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [healthDialogOpen, setHealthDialogOpen] = useState(false);
  const [healthCheckBusy, setHealthCheckBusy] = useState(false);
  const [liveBotHealthOverride, setLiveBotHealthOverride] = useState<BotHealthSummary | null>(null);
  const [waGatewayStatus, setWaGatewayStatus] = useState<WhatsAppDiagnosticsInfo | null>(null);
  const [diagnosticsData, setDiagnosticsData] = useState<UnifiedDiagnosticsData | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [cronGuideOpen, setCronGuideOpen] = useState(false);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);
  const [nowWibMinutes, setNowWibMinutes] = useState(() => getCurrentWibMinutes());

  const waStatusAbortRef = useRef<AbortController | null>(null);
  const diagnosticsAbortRef = useRef<AbortController | null>(null);
  const diagnosticsInFlightRef = useRef(false);
  const lastAutoSyncAtRef = useRef(0);

  const fetchWaStatus = useCallback(async () => {
    waStatusAbortRef.current?.abort();
    const controller = new AbortController();
    waStatusAbortRef.current = controller;

    try {
      const response = await fetch("/api/whatsapp/status", {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = (await response.json()) as {
        ok: boolean;
        data?: WhatsAppDiagnosticsInfo;
      };
      if (!controller.signal.aborted && response.ok && body.ok && body.data) {
        setWaGatewayStatus(body.data);
        lastAutoSyncAtRef.current = Date.now();
      }
    } catch {
      // Abaikan abort atau browser offline; status ditangani oleh connectionState.
    } finally {
      if (waStatusAbortRef.current === controller) {
        waStatusAbortRef.current = null;
      }
    }
  }, []);

  const fetchUnifiedDiagnostics = useCallback(async (options?: { background?: boolean }) => {
    if (options?.background && diagnosticsInFlightRef.current) {
      return;
    }

    diagnosticsAbortRef.current?.abort();
    const controller = new AbortController();
    diagnosticsAbortRef.current = controller;
    diagnosticsInFlightRef.current = true;
    setDiagnosticsLoading(true);

    try {
      const response = await fetch("/api/health/diagnostics", {
        cache: "no-store",
        signal: controller.signal,
      });
      const body = (await response.json()) as {
        ok: boolean;
        data?: UnifiedDiagnosticsData;
      };
      if (!controller.signal.aborted && response.ok && body.ok && body.data) {
        setDiagnosticsData(body.data);
        setWaGatewayStatus(body.data.whatsapp);
        if (body.data.botHealth) {
          setLiveBotHealthOverride(body.data.botHealth);
        }
        lastAutoSyncAtRef.current = Date.now();
      }
    } catch {
      // Biarkan panel diagnosa tetap menampilkan data terakhir yang tersedia.
    } finally {
      if (diagnosticsAbortRef.current === controller) {
        diagnosticsAbortRef.current = null;
        diagnosticsInFlightRef.current = false;
        setDiagnosticsLoading(false);
      }
    }
  }, []);

  const handleWaPausedDetected = useCallback(() => {
    const buildPausedInfo = (
      prev: WhatsAppDiagnosticsInfo | null,
    ): WhatsAppDiagnosticsInfo => ({
      configured: true,
      ok: false,
      paused: true,
      outboundEnabled: false,
      healthState: "paused",
      status: "paused",
      label: "Dijeda",
      detail:
        typeof prev?.memoryMb === "number"
          ? `Dijeda via /bot off · RAM ${prev.memoryMb} MB`
          : "Dijeda via /bot off",
      uptimeSec: prev?.uptimeSec ?? null,
      memoryMb: prev?.memoryMb ?? null,
      lastError: null,
    });

    setWaGatewayStatus((prev) => buildPausedInfo(prev));
    setDiagnosticsData((prev) =>
      prev
        ? {
            ...prev,
            whatsapp: buildPausedInfo(prev.whatsapp),
          }
        : prev,
    );
    lastAutoSyncAtRef.current = Date.now();
  }, []);

  useEffect(() => {
    void fetchWaStatus();
  }, [fetchWaStatus, data.recipient.channel, data.recipient.whatsapp]);

  useEffect(() => {
    if (!manualModalOpen) return;
    void fetchWaStatus();
  }, [manualModalOpen, fetchWaStatus]);

  useEffect(() => {
    if (!healthDialogOpen) {
      diagnosticsAbortRef.current?.abort();
      diagnosticsAbortRef.current = null;
      diagnosticsInFlightRef.current = false;
      setDiagnosticsLoading(false);
      return;
    }

    void fetchUnifiedDiagnostics();
    const pollInterval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchUnifiedDiagnostics({ background: true });
      }
    }, 12_000);

    return () => {
      window.clearInterval(pollInterval);
      diagnosticsAbortRef.current?.abort();
      diagnosticsAbortRef.current = null;
      diagnosticsInFlightRef.current = false;
    };
  }, [healthDialogOpen, fetchUnifiedDiagnostics]);

  useEffect(() => {
    const THROTTLE_MS = 5_000;

    function syncOnReturn() {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastAutoSyncAtRef.current < THROTTLE_MS) return;
      lastAutoSyncAtRef.current = now;
      if (healthDialogOpen) {
        void fetchUnifiedDiagnostics({ background: true });
      } else {
        void fetchWaStatus();
      }
    }

    document.addEventListener("visibilitychange", syncOnReturn);
    window.addEventListener("focus", syncOnReturn);
    return () => {
      document.removeEventListener("visibilitychange", syncOnReturn);
      window.removeEventListener("focus", syncOnReturn);
    };
  }, [healthDialogOpen, fetchUnifiedDiagnostics, fetchWaStatus]);

  useEffect(() => {
    return () => {
      waStatusAbortRef.current?.abort();
      diagnosticsAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setNowWibMinutes(getCurrentWibMinutes());
    const interval = window.setInterval(() => {
      setNowWibMinutes(getCurrentWibMinutes());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [data.nowWibIso]);

  useEffect(() => {
    setPauseDraft(data.pauseConfig.paused);
    if (!pauseNoteDirty) {
      setPauseNote(data.pauseConfig.note ?? "");
    }
  }, [data.pauseConfig.paused, data.pauseConfig.note, pauseNoteDirty]);

  useEffect(() => {
    setLiveBotHealthOverride(null);
  }, [data.version, data.botHealth.checkedAt]);

  useEffect(() => {
    if (!cronGuideOpen && !healthDialogOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setCronGuideOpen(false);
        setHealthDialogOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cronGuideOpen, healthDialogOpen]);

  const baseBotHealth = liveBotHealthOverride ?? data.botHealth;
  const effectiveBotHealth: BotHealthSummary =
    connectionState === "offline"
      ? {
          ...baseBotHealth,
          state: "offline",
          label: "Koneksi Terputus",
          severity: "error",
          summary: "Browser lagi offline atau server belum nyambung.",
          detail: "Cek koneksi internet lalu tekan Cek Koneksi ya.",
        }
      : baseBotHealth;

  async function handleRunHealthCheck() {
    setHealthCheckBusy(true);
    setStatusFeedback(null);

    try {
      const [checkRes] = await Promise.all([
        fetch("/api/health/check", { method: "POST", cache: "no-store" }),
        fetchUnifiedDiagnostics(),
      ]);
      const body = (await checkRes.json()) as {
        ok: boolean;
        message?: string;
        data?: {
          botHealth?: BotHealthSummary;
        };
      };

      if (!checkRes.ok || !body.ok || !body.data?.botHealth) {
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal ngecek kesehatan sistem.",
        });
        return;
      }

      setLiveBotHealthOverride(body.data.botHealth);
      setStatusFeedback({
        type: body.data.botHealth.severity === "error" ? "error" : "success",
        text: body.message ?? "Cek kesehatan sistem selesai!",
      });
      await onRefresh();
    } catch {
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal waktu ngecek kesehatan sistem.",
      });
    } finally {
      setHealthCheckBusy(false);
    }
  }

  const isConfirmed = data.attendance !== null;
  const todayOffStatus = data.todayOffDay;
  const tomorrowOffStatus = data.tomorrowOffDay;
  const isTodayOff = todayOffStatus.isOff;
  const isTomorrowOff = tomorrowOffStatus.isOff;

  const activeStageTimesText = (["morning", "afternoon", "urgent"] as const)
    .filter((stage) => data.schedule[stage].enabled)
    .map((stage) => formatHmTimeWibLabel(data.schedule[stage].time))
    .join(", ");

  const nextWaitingStage = data.timeline.find((item) => item.status === "waiting");

  const enabledStagesCount = data.timeline.filter((item) => item.status !== "disabled").length;
  const sentStagesCount = data.timeline.filter((item) => item.status === "sent").length;

  const nextScheduleCountdownText = (() => {
    if (isTodayOff) {
      return data.nextActiveInfo.label;
    }
    if (isConfirmed) {
      return isTomorrowOff ? data.nextActiveInfo.label : "Pengingat berhenti sampai besok";
    }
    if (pauseDraft) {
      return "Bot lagi dijeda manual";
    }
    if (!nextWaitingStage) {
      return "Semua jadwal hari ini beres";
    }
    const targetMinutes = hmTimeToMinutes(data.schedule[nextWaitingStage.stage].time);
    const diff = targetMinutes - nowWibMinutes;
    if (diff <= 0) {
      return "Masuk jam kirim";
    }
    const hours = Math.floor(diff / 60);
    const mins = diff % 60;
    if (hours === 0) {
      return `${mins} mnt lagi`;
    }
    return mins === 0 ? `±${hours} jam lagi` : `±${hours} jam ${mins} mnt lagi`;
  })();

  function scrollToCustomMessage() {
    const el = document.getElementById("custom-message-textarea");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      if (el instanceof HTMLTextAreaElement) {
        el.focus({ preventScroll: true });
      }
    }
  }

  async function handleManualConfirmToday() {
    setConfirmingManual(true);
    setStatusFeedback(null);

    try {
      const response = await fetch("/api/attendance/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ manual: true, date: data.todayWib }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal nyatet absen manual.",
        });
        return;
      }

      setStatusFeedback({
        type: "success",
        text: body.message ?? "Sip, absen hari ini udah ditandai!",
      });
      await onRefresh();
    } catch {
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal waktu nyimpan absen manual.",
      });
    } finally {
      setConfirmingManual(false);
    }
  }

  async function toggleQuickOffDay(target: "today" | "tomorrow") {
    const targetDate = target === "today" ? data.todayWib : data.tomorrowWib;
    const targetStatus = target === "today" ? todayOffStatus : tomorrowOffStatus;

    setQuickOffBusy(target);
    setStatusFeedback(null);

    try {
      let response: Response;
      if (targetStatus.isOff && (targetStatus.source === "weekly" || targetStatus.source === "both")) {
        response = await fetch("/api/attendance/off-days", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: targetDate, activeOverride: true }),
        });
      } else if (targetStatus.isOff) {
        response = await fetch(`/api/attendance/off-days?date=${encodeURIComponent(targetDate)}`, {
          method: "DELETE",
        });
      } else if (targetStatus.overriddenActive) {
        response = await fetch("/api/attendance/off-days", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ date: targetDate, activeOverride: false }),
        });
      } else {
        response = await fetch("/api/attendance/off-days", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dates: [targetDate],
            note: target === "today" ? "Libur hari ini" : "Libur besok",
          }),
        });
      }

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal ubah status libur.",
        });
        return;
      }

      setStatusFeedback({
        type: "success",
        text: body.message ?? "Status libur udah kesimpan!",
      });
      await onRefresh();
    } catch {
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal waktu ubah tanggal libur.",
      });
    } finally {
      setQuickOffBusy(null);
    }
  }

  async function handleConfirmReset() {
    setResetting(true);
    setStatusFeedback(null);

    try {
      const response = await fetch("/api/attendance/reset", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clearSentLocks }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal mereset status absen.",
        });
        return;
      }

      setResetDialogOpen(false);
      setClearSentLocks(false);
      setStatusFeedback({
        type: "success",
        text: body.message ?? "Status absen hari ini udah direset.",
      });
      await onRefresh();
    } catch {
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal saat mereset status hari ini.",
      });
    } finally {
      setResetting(false);
    }
  }

  async function savePauseConfig(nextPaused: boolean, nextNote: string) {
    setSavingPause(true);
    setStatusFeedback(null);

    try {
      const response = await fetch("/api/attendance/pause", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paused: nextPaused,
          note: nextPaused ? nextNote.trim() || undefined : undefined,
        }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setPauseDraft(data.pauseConfig.paused);
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal ubah Mode Jeda Bot.",
        });
        return;
      }

      setPauseNoteDirty(false);
      setStatusFeedback({
        type: "success",
        text: nextPaused ? "Bot udah dijeda sementara." : "Bot aktif lagi nih!",
      });
      await onRefresh();
    } catch {
      setPauseDraft(data.pauseConfig.paused);
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan status bot.",
      });
    } finally {
      setSavingPause(false);
    }
  }

  async function handleCheckNow() {
    setCheckingNow(true);
    setStatusFeedback(null);

    try {
      const response = await fetch("/api/attendance/check-now", {
        method: "POST",
      });
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: { status?: string; scheduledTimeWib?: string };
      };
      if (!response.ok || !body.ok) {
        setStatusFeedback({
          type: "error",
          text: body.message ?? "Gagal mengecek jadwal saat ini.",
        });
        return;
      }

      setStatusFeedback({
        type: "success",
        text: body.message ?? "Evaluasi jadwal selesai!",
      });
      await onRefresh();
    } catch {
      setStatusFeedback({
        type: "error",
        text: "Koneksi gagal saat menjalankan pengecekan jadwal.",
      });
    } finally {
      setCheckingNow(false);
    }
  }

  const cronEndpointUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/api/cron/attendance`
      : "https://<domain-vercel-anda>/api/cron/attendance";

  const activeChannel = data.recipient.channel ?? "email";
  const usesWa = activeChannel === "whatsapp" || activeChannel === "both";
  const missingWaNumber = usesWa && !data.recipient.whatsapp;
  const waState = resolveWaHealthState(waGatewayStatus);
  const waPaused = waState === "paused";
  const waDisconnected = usesWa && Boolean(data.recipient.whatsapp) && waState === "error";

  const heroPillSeverity: "error" | "warning" | "ok" =
    effectiveBotHealth.severity === "error" || waDisconnected
      ? "error"
      : effectiveBotHealth.severity === "warning" || waPaused || missingWaNumber
        ? "warning"
        : "ok";

  const primaryBadgeLabel = (() => {
    if (effectiveBotHealth.severity === "error") {
      return isTodayOff ? "Libur · Perlu Cek" : effectiveBotHealth.label;
    }
    if (waDisconnected) {
      return isTodayOff ? "Libur · WA Terputus" : "WA Terputus";
    }
    if (effectiveBotHealth.severity === "warning") {
      return effectiveBotHealth.label;
    }
    if (waPaused) {
      return isTodayOff ? "Libur · WA Dijeda" : "WA Dijeda";
    }
    if (missingWaNumber) {
      return isTodayOff ? "Libur · Nomor WA Kosong" : "Bot Aktif · Nomor WA Kosong";
    }
    if (effectiveBotHealth.state === "holiday") {
      return "Libur · Sistem Sehat";
    }
    return "Bot Aktif · Sistem Sehat";
  })();

  const statusHighlightClass = isConfirmed
    ? "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
    : isTodayOff
      ? "bg-[var(--hero-soft)] text-[var(--hero-dark)]"
      : pauseDraft
        ? "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]"
        : "bg-[var(--hero-soft)] text-[var(--ink-primary)]";

  const schedulerBadgeClass =
    heroPillSeverity === "error"
      ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] border-[var(--border-ink)] dark:border-[#F87171]/50"
      : heroPillSeverity === "warning"
        ? "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)] border-[var(--border-ink)] dark:border-[#FBBF24]/50"
        : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)] border-[var(--border-ink)] dark:border-[#34D399]/50";

  const schedulerDotClass =
    heroPillSeverity === "error"
      ? "bg-[var(--pastel-red-fg)]"
      : heroPillSeverity === "warning"
        ? "bg-[var(--pastel-amber-fg)]"
        : "bg-[var(--pastel-green-fg)] animate-status-dot";

  const channelBadgeLabel =
    activeChannel === "both"
      ? "Email + WA"
      : activeChannel === "whatsapp"
        ? "WhatsApp"
        : "Email";

  return (
    <div className="space-y-4">
      {data.pinMigrationRecommended ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-4 py-3 text-xs font-semibold leading-relaxed text-[var(--pastel-amber-fg)]"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>
              Kamu masih pakai PIN bawaan lama nih. Yuk ganti ke <strong>PIN 6 digit</strong> lewat{" "}
              {onOpenSecurityModal ? (
                <button
                  type="button"
                  onClick={onOpenSecurityModal}
                  className="font-extrabold underline"
                >
                  Keamanan &amp; Ubah PIN
                </button>
              ) : (
                <strong>Keamanan &amp; Ubah PIN</strong>
              )}{" "}
              di pojok kanan atas.
            </span>
          </div>
        </div>
      ) : null}

      {/* HERO CARD: Status Hari Ini dengan Candy-Stripe Stationery Ribbon */}
      <section
        aria-labelledby="today-status-heading"
        className="stationery-card overflow-hidden"
      >
        <div className="candy-stripe-ribbon" aria-hidden="true" />

        <div className="p-4 sm:p-6">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-stretch lg:gap-5">
            {/* Kolom Kiri: Status Utama Hari Ini */}
            <div className="flex h-full min-w-0 flex-col justify-between gap-4 lg:col-span-6">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHealthDialogOpen((prev) => !prev)}
                  aria-expanded={healthDialogOpen}
                  title="Klik untuk melihat Diagnosa Kesehatan Bot"
                  className={`tactile-squish inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 py-1 text-xs font-extrabold ${schedulerBadgeClass}`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${schedulerDotClass}`} aria-hidden="true" />
                  <span>{primaryBadgeLabel}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 shrink-0 opacity-80 transition-transform duration-200 ${
                      healthDialogOpen ? "rotate-180" : ""
                    }`}
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                </button>

                <span className="inline-flex min-h-[36px] items-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3 py-1 text-xs font-bold text-[var(--hero-dark)]">
                  Untuk {data.recipient.name}
                </span>

                <span className="inline-flex min-h-[36px] items-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-3 py-1 text-xs font-bold text-[var(--ink-primary)]">
                  Kanal: {channelBadgeLabel}
                </span>
              </div>

              <div className={`rounded-2xl border-2 border-[var(--border-ink)] p-4 sm:p-5 ${statusHighlightClass}`}>
                <div className="flex items-start gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)]">
                    {isConfirmed ? (
                      <CheckCircle2 className="h-6 w-6 text-[var(--pastel-green-fg)]" strokeWidth={2.2} aria-hidden="true" />
                    ) : isTodayOff ? (
                      <CalendarOff className="h-6 w-6 text-[var(--hero-dark)]" strokeWidth={2.2} aria-hidden="true" />
                    ) : pauseDraft ? (
                      <PauseCircle className="h-6 w-6 text-[var(--pastel-amber-fg)]" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <Clock className="h-6 w-6 text-[var(--hero)]" strokeWidth={2.2} aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <h1
                      id="today-status-heading"
                      className="font-display text-[28px] font-extrabold leading-tight tracking-tight text-[var(--ink-primary)] sm:text-[34px]"
                    >
                      {isConfirmed
                        ? "Sudah Absen"
                        : isTodayOff
                          ? "Hari Ini Libur"
                          : "Belum Absen"}
                    </h1>
                    <p className="mt-1 text-xs font-semibold leading-relaxed text-[var(--ink-primary)]/85 sm:text-sm">
                      {data.attendance ? (
                        <>
                          Tercatat jam{" "}
                          <strong className="font-mono-num text-[var(--ink-primary)]">
                            {formatIsoToWibTime(data.attendance.confirmedAt)}
                          </strong>{" "}
                          (
                          {(() => {
                            const source =
                              data.attendance.source ??
                              (data.attendance.confirmedBy === "dashboard_manual"
                                ? "manual"
                                : data.attendance.confirmedBy === "whatsapp"
                                  ? "whatsapp"
                                  : data.attendance.confirmedBy === "email"
                                    ? "email"
                                    : "link");
                            if (source === "whatsapp") return "lewat WhatsApp";
                            if (source === "email") return "lewat Email";
                            if (source === "manual") return "manual dashboard";
                            return "lewat link konfirmasi";
                          })()}
                          ).
                        </>
                      ) : isTodayOff ? (
                        <>
                          Pengingat otomatis off hari ini
                          {todayOffStatus.reasonLabel || todayOffStatus.note
                            ? ` (${todayOffStatus.reasonLabel ?? todayOffStatus.note})`
                            : ""}
                          .
                        </>
                      ) : todayOffStatus.overriddenActive ? (
                        "Aktif khusus hari ini (override libur rutin). Lagi nunggu konfirmasi absen."
                      ) : pauseDraft ? (
                        <>
                          Pengingat otomatis lagi dijeda sementara
                          {data.pauseConfig.note ? ` (${data.pauseConfig.note})` : ""}.
                        </>
                      ) : (
                        "Lagi nunggu konfirmasi absen hari ini."
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {/* Strip Progress & Info Catatan */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2">
                  <span className="flex items-center gap-1" aria-hidden="true">
                    {data.timeline.map((item) => {
                      const isNext =
                        !isConfirmed &&
                        !isTodayOff &&
                        !pauseDraft &&
                        nextWaitingStage?.stage === item.stage;
                      const segClass =
                        item.status === "sent"
                          ? "bg-[var(--pastel-green-fg)]"
                          : isNext
                            ? "bg-[var(--hero)]"
                            : item.status === "missed"
                              ? "bg-[var(--pastel-red-fg)]"
                              : "bg-[var(--border-dashed)]";
                      return (
                        <span
                          key={item.stage}
                          className={`h-2 w-4 rounded-full border border-[var(--border-ink)] ${segClass}`}
                        />
                      );
                    })}
                  </span>
                  <span className="font-mono-num font-extrabold text-[var(--ink-primary)]">
                    {isConfirmed
                      ? "Beres hari ini"
                      : isTodayOff
                        ? "Lagi libur"
                        : `${sentStagesCount}/${enabledStagesCount} terkirim`}
                  </span>
                </div>

                <span className="hidden h-3.5 w-0.5 bg-[var(--border-dashed)] sm:inline-block" aria-hidden="true" />

                <span className="font-mono-num font-semibold text-[var(--ink-secondary)]">
                  {nextScheduleCountdownText}
                </span>

                <span className="hidden h-3.5 w-0.5 bg-[var(--border-dashed)] sm:inline-block" aria-hidden="true" />

                <button
                  type="button"
                  onClick={scrollToCustomMessage}
                  className="tactile-squish inline-flex items-center gap-1.5 font-bold text-[var(--hero-dark)] hover:underline"
                >
                  <span
                    className={`h-2 w-2 rounded-full border border-[var(--border-ink)] ${
                      data.customMessage ? "bg-[var(--hero)]" : "bg-[var(--border-dashed)]"
                    }`}
                    aria-hidden="true"
                  />
                  {data.customMessage ? (
                    <span>
                      Catatan aktif ({data.customMessage.scope === "always" ? "Terus" : "Hari ini"})
                    </span>
                  ) : (
                    <span className="text-[var(--ink-secondary)]">Belum ada catatan</span>
                  )}
                </button>
              </div>
            </div>

            {/* Kolom Kanan: Rangkaian Pengingat Hari Ini */}
            <div className="flex min-w-0 flex-col justify-between space-y-2.5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                  Rangkaian Pengingat Hari Ini
                </span>
                {!isConfirmed && !isTodayOff && !pauseDraft && nextWaitingStage ? (
                  <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] px-2.5 py-0.5 text-[11px] font-extrabold text-[var(--hero-dark)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--hero-dark)]" aria-hidden="true" />
                    <span>Berikutnya: {nextWaitingStage.scheduledTimeWib}</span>
                  </span>
                ) : null}
              </div>

              <div className="grid flex-1 grid-cols-1 items-stretch gap-2.5 sm:grid-cols-3">
                {data.timeline.map((item) => {
                  const badge = TIMELINE_META[item.status];
                  const isNextStage =
                    !isConfirmed &&
                    !isTodayOff &&
                    !pauseDraft &&
                    nextWaitingStage?.stage === item.stage;
                  const hasIcs = data.icsConfig.enabledStages[item.stage];

                  return (
                    <div
                      key={item.stage}
                      className={`flex h-full min-w-0 flex-col justify-between rounded-2xl border-2 border-[var(--border-ink)] p-3 ${
                        isNextStage ? "bg-[var(--hero-tint)]" : "bg-[var(--bg-canvas)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-mono-num flex items-center gap-1.5 whitespace-nowrap text-sm font-extrabold text-[var(--ink-primary)]">
                          {isNextStage ? (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full bg-[var(--hero)]"
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>{item.scheduledTimeWib}</span>
                        </p>
                        <p className="mt-0.5 truncate whitespace-nowrap text-xs font-semibold text-[var(--ink-secondary)]">
                          {item.stage === "morning"
                            ? "Pagi"
                            : item.stage === "afternoon"
                              ? "Siang / Sore"
                              : "Urgent + Alert"}
                        </p>
                      </div>

                      <div className="mt-2.5 flex min-h-[24px] flex-wrap items-center gap-1">
                        {(() => {
                          const waIssue =
                            usesWa &&
                            (!data.recipient.whatsapp || waState === "paused" || waState === "error");
                          const waIssueTitle = !data.recipient.whatsapp
                            ? "Nomor WA belum diisi"
                            : waState === "paused"
                              ? "WA dijeda via /bot off"
                              : "WA Gateway sedang terputus";
                          const waIssueDotClass =
                            waState === "error"
                              ? "bg-[var(--pastel-red-fg)]"
                              : "bg-[var(--pastel-amber-fg)]";

                          if (activeChannel === "whatsapp") {
                            return (
                              <span
                                title={waIssue ? waIssueTitle : "Pengingat dikirim via WhatsApp"}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--pastel-green-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--pastel-green-fg)]"
                              >
                                <MessageCircle className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>WA</span>
                                {waIssue ? (
                                  <span
                                    className={`ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${waIssueDotClass}`}
                                    aria-label={waIssueTitle}
                                  />
                                ) : null}
                              </span>
                            );
                          }

                          if (activeChannel === "both") {
                            return (
                              <>
                                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2 py-0.5 text-[10px] font-bold text-[var(--ink-primary)]">
                                  <Mail className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                  <span>Email</span>
                                </span>
                                <span
                                  title={waIssue ? waIssueTitle : "WhatsApp aktif"}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--pastel-green-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--pastel-green-fg)]"
                                >
                                  <MessageCircle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                  <span>WA</span>
                                  {waIssue ? (
                                    <span
                                      className={`ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${waIssueDotClass}`}
                                      aria-label={waIssueTitle}
                                    />
                                  ) : null}
                                </span>
                                {hasIcs ? (
                                  <span
                                    title="Lampiran kalender .ics pada email"
                                    className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--hero-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--hero-dark)]"
                                  >
                                    <Calendar className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                    <span>.ics</span>
                                  </span>
                                ) : null}
                              </>
                            );
                          }

                          return hasIcs ? (
                            <>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2 py-0.5 text-[10px] font-bold text-[var(--ink-primary)]">
                                <Mail className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>Email</span>
                              </span>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--hero-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--hero-dark)]">
                                <Calendar className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>.ics</span>
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2 py-0.5 text-[10px] font-bold text-[var(--ink-primary)]">
                              <Mail className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                              <span>Email</span>
                            </span>
                          );
                        })()}
                      </div>

                      <div className="mt-auto flex items-center pt-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${badge.className}`}
                        >
                          {item.status === "sent" ? (
                            <Check className="h-3 w-3" strokeWidth={2.4} aria-hidden="true" />
                          ) : item.status === "missed" ? (
                            <AlertTriangle className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
                          ) : item.status === "paused" ? (
                            <PauseCircle className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          ) : item.status === "off_day" ? (
                            <CalendarOff className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          ) : item.status === "disabled" ? (
                            <BellOff className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          ) : item.status === "cancelled" ? (
                            <Ban className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          ) : (
                            <Clock className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          )}
                          <span>{badge.label}</span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Banner Peringatan Inline: HANYA tampil saat scheduler/sistem sedang bermasalah atau lambat */}
          {effectiveBotHealth.severity !== "ok" ? (
            <div
              role="status"
              className={`mt-4 flex flex-col gap-3 rounded-2xl border-2 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                effectiveBotHealth.severity === "error"
                  ? "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] dark:border-[#F87171]/50"
                  : "border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)] dark:border-[#FBBF24]/50"
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <div>
                  <p className="font-extrabold">{effectiveBotHealth.summary}</p>
                  <p className="mt-0.5 font-medium leading-relaxed opacity-90">
                    {effectiveBotHealth.detail}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {effectiveBotHealth.state === "scheduler_down" ||
                effectiveBotHealth.state === "scheduler_delayed" ? (
                  <button
                    type="button"
                    onClick={() => setCronGuideOpen(true)}
                    className="btn-hero inline-flex min-h-[42px] items-center justify-center rounded-full px-4 text-xs font-extrabold"
                  >
                    Panduan Cron
                  </button>
                ) : effectiveBotHealth.state === "no_schedule" ? (
                  <a
                    href="#bot-settings-heading"
                    className="btn-hero inline-flex min-h-[42px] items-center justify-center rounded-full px-4 text-xs font-extrabold"
                  >
                    Buka Jam Kirim
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={healthCheckBusy}
                    onClick={() => void handleRunHealthCheck()}
                    className="btn-secondary inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${healthCheckBusy ? "animate-spin" : ""}`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <span>{healthCheckBusy ? "Mengecek..." : "Cek Koneksi"}</span>
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {statusFeedback ? (
            <div
              role={statusFeedback.type === "error" ? "alert" : "status"}
              className={`mt-4 flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-sm font-semibold ${
                statusFeedback.type === "error"
                  ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                  : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              }`}
            >
              {statusFeedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{statusFeedback.text}</span>
            </div>
          ) : null}

          {/* Tombol Aksi Cepat Kapsul: 2 Grup Jelas (1 Baris Sejajar di Desktop, Grid Simetris di Mobile) */}
          <div className="mt-4 flex flex-col gap-2.5 border-t-2 border-[var(--border-ink)] pt-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
            {/* Grup Kiri: Aksi Harian */}
            <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
              <button
                type="button"
                onClick={() => setManualModalOpen(true)}
                className="btn-hero inline-flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-xs font-extrabold md:w-auto sm:text-[13px]"
              >
                <Send className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                <span>Kirim Pengingat Sekarang</span>
              </button>

              {!isConfirmed ? (
                <button
                  type="button"
                  onClick={() => void handleManualConfirmToday()}
                  disabled={confirmingManual}
                  className="btn-success-pill inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold disabled:opacity-60 md:w-auto"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  <span>{confirmingManual ? "Menyimpan..." : "Tandai Sudah Absen"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setResetDialogOpen(true)}
                  className="btn-secondary inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold md:w-auto"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span>Reset Status</span>
                </button>
              )}

              <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto">
                <button
                  type="button"
                  disabled={quickOffBusy !== null}
                  onClick={() => void toggleQuickOffDay("today")}
                  title={
                    isTodayOff && (todayOffStatus.source === "weekly" || todayOffStatus.source === "both")
                      ? "Aktifkan pengingat khusus hari ini tanpa mengubah jadwal libur rutin minggu depan"
                      : undefined
                  }
                  className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[var(--border-ink)] px-3.5 py-2 text-xs font-bold disabled:opacity-50 ${
                    isTodayOff
                      ? "bg-[var(--hero-soft)] text-[var(--hero-dark)]"
                      : todayOffStatus.overriddenActive
                        ? "bg-[var(--hero-tint)] text-[var(--hero-dark)]"
                        : "bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                  }`}
                >
                  <CalendarOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span className="truncate">
                    {quickOffBusy === "today"
                      ? "..."
                      : isTodayOff
                        ? todayOffStatus.source === "weekly" || todayOffStatus.source === "both"
                          ? "Aktifkan Hari Ini"
                          : "Batal Libur Hari Ini"
                        : todayOffStatus.overriddenActive
                          ? "Kembalikan Libur"
                          : "Liburkan Hari Ini"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={quickOffBusy !== null}
                  onClick={() => void toggleQuickOffDay("tomorrow")}
                  title={
                    isTomorrowOff && (tomorrowOffStatus.source === "weekly" || tomorrowOffStatus.source === "both")
                      ? "Aktifkan pengingat khusus besok tanpa mengubah jadwal libur rutin minggu depan"
                      : undefined
                  }
                  className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[var(--border-ink)] px-3.5 py-2 text-xs font-bold disabled:opacity-50 ${
                    isTomorrowOff
                      ? "bg-[var(--hero-soft)] text-[var(--hero-dark)]"
                      : tomorrowOffStatus.overriddenActive
                        ? "bg-[var(--hero-tint)] text-[var(--hero-dark)]"
                        : "bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                  }`}
                >
                  <CalendarOff className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span className="truncate">
                    {quickOffBusy === "tomorrow"
                      ? "..."
                      : isTomorrowOff
                        ? tomorrowOffStatus.source === "weekly" || tomorrowOffStatus.source === "both"
                          ? "Aktifkan Besok"
                          : "Batal Libur Besok"
                        : tomorrowOffStatus.overriddenActive
                          ? "Kembalikan Libur Besok"
                          : "Liburkan Besok"}
                  </span>
                </button>
              </div>
            </div>

            {/* Grup Kanan: Kontrol Bot */}
            <div className="grid w-full grid-cols-2 gap-2 md:flex md:w-auto md:items-center">
              {pauseDraft ? (
                <button
                  type="button"
                  disabled={savingPause}
                  onClick={() => {
                    setPauseDraft(false);
                    setPauseNoteExpanded(false);
                    void savePauseConfig(false, pauseNote);
                  }}
                  className="btn-success-pill inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  <span>{savingPause ? "Mengaktifkan..." : "Aktifkan Bot"}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={savingPause}
                  onClick={() => {
                    setPauseDraft(true);
                    setPauseNoteExpanded(true);
                    void savePauseConfig(true, pauseNote);
                  }}
                  className="btn-warning-pill inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-extrabold disabled:opacity-50"
                >
                  <Pause className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  <span>{savingPause ? "Menjeda..." : "Jeda Bot"}</span>
                </button>
              )}

              <button
                type="button"
                aria-expanded={pauseNoteExpanded}
                onClick={() => setPauseNoteExpanded((prev) => !prev)}
                className="btn-secondary inline-flex min-h-[44px] items-center justify-center whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-bold"
              >
                {pauseNoteExpanded ? "Tutup Catatan" : "Catatan Jeda"}
              </button>
            </div>
          </div>

          {pauseNoteExpanded ? (
            <div className="mt-3 flex flex-col gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3 sm:flex-row sm:items-center">
              <label htmlFor="quick-pause-note" className="sr-only">
                Catatan jeda bot
              </label>
              <input
                id="quick-pause-note"
                type="text"
                maxLength={240}
                value={pauseNote}
                onChange={(event) => {
                  setPauseNote(event.target.value);
                  setPauseNoteDirty(true);
                }}
                placeholder="Catatan jeda opsional (mis. Cuti sampai Senin)"
                className="stationery-input min-h-[44px] flex-1 px-3.5 text-base sm:text-xs"
              />
              <button
                type="button"
                disabled={savingPause}
                onClick={() => void savePauseConfig(pauseDraft, pauseNote)}
                className="btn-hero min-h-[44px] shrink-0 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
              >
                {savingPause ? "Menyimpan..." : "Simpan Catatan"}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <AttendanceCalendarCard
        todayWib={data.todayWib}
        recipientName={data.recipient.name}
        syncVersion={data.version}
        onHistoryChanged={onRefresh}
      />

      {/* Baris Grid 1: Catatan Kecil & Pengaturan Bot (Sejajar Simetris) */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 lg:gap-5">
        <CustomMessageCard
          customMessage={data.customMessage}
          recipientName={data.recipient.name}
          channel={data.recipient.channel}
          onChanged={onRefresh}
        />

        <BotSettingsCard
          recipient={data.recipient}
          senderName={data.senderName}
          schedule={data.schedule}
          icsConfig={data.icsConfig}
          partnerBotEnabled={data.partnerBotEnabled}
          onRecipientUpdated={onRecipientUpdated}
          onConfigChanged={onRefresh}
        />
      </div>

      {/* Baris Grid 2: Jadwal Libur & Aktivitas Terakhir (Sejajar Simetris, Tinggi Sama di Desktop) */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 lg:gap-5">
        <OffDaysCard
          todayWib={data.todayWib}
          tomorrowWib={data.tomorrowWib}
          upcomingOffDays={data.upcomingOffDays}
          weeklyOffDays={data.weeklyOffDays}
          onChanged={onRefresh}
        />

        <ActivityLogsCard logs={data.logs} />
      </div>

      <ManualTriggerModal
        open={manualModalOpen}
        todayWib={data.todayWib}
        recipientName={data.recipient.name}
        recipientEmail={data.recipient.email}
        recipientWhatsapp={data.recipient.whatsapp}
        recipientChannel={data.recipient.channel}
        waGatewayState={waState}
        waGatewayOk={waGatewayStatus?.ok ?? null}
        waGatewayLabel={waGatewayStatus?.label}
        defaultSenderName={data.senderName}
        isAlreadyConfirmed={isConfirmed}
        activeCustomMessage={data.customMessage?.message ?? null}
        icsConfig={data.icsConfig}
        onClose={() => setManualModalOpen(false)}
        onSent={onRefresh}
        onWaPausedDetected={handleWaPausedDetected}
      />

      <ConfirmDialog
        open={resetDialogOpen}
        title="Reset Status Absen Hari Ini?"
        description={`Status konfirmasi tanggal ${data.todayWib} bakal dibalikin ke Belum Absen, dan pengingat berikutnya hari ini aktif lagi.`}
        confirmLabel="Ya, Reset Status"
        tone="danger"
        busy={resetting}
        extraContent={
          <label
            htmlFor="reset-clear-locks"
            className="flex min-h-[44px] items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3 text-xs font-medium leading-relaxed text-[var(--ink-primary)]"
          >
            <input
              id="reset-clear-locks"
              type="checkbox"
              checked={clearSentLocks}
              onChange={(event) => setClearSentLocks(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[var(--hero)]"
            />
            <span>
              Hapus juga penanda tahap terkirim hari ini ({activeStageTimesText || "semua tahap"}) biar tahap yang sama bisa dikirim ulang oleh cron.
            </span>
          </label>
        }
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => {
          setResetDialogOpen(false);
          setClearSentLocks(false);
        }}
      />

      {/* Bottom Sheet / Modal: Diagnosa Kesehatan Bot */}
      {healthDialogOpen ? (
        (() => {
          const waInfo = diagnosticsData?.whatsapp ?? waGatewayStatus;
          const waModalState = resolveWaHealthState(waInfo);

          const unifiedChecks: Array<{
            label: string;
            status: "ok" | "warning" | "error";
            badgeText?: string;
            detail: string;
            actionLabel?: string;
            onAction?: () => void;
          }> = [
            {
              label: "WhatsApp Gateway (VPS)",
              status:
                diagnosticsLoading && !waInfo
                  ? "warning"
                  : waModalState === "ok"
                    ? "ok"
                    : waModalState === "paused" ||
                        waInfo?.status === "unconfigured" ||
                        waInfo?.status === "pairing"
                      ? "warning"
                      : "error",
              badgeText:
                diagnosticsLoading && !waInfo
                  ? "Memeriksa..."
                  : waModalState === "ok"
                    ? "Terhubung"
                    : waModalState === "paused"
                      ? "Dijeda"
                      : waInfo?.label ?? "Terputus",
              detail: waInfo ? waInfo.detail : "Memeriksa gateway...",
            },
            {
              label: "Layanan Email (SMTP)",
              status: diagnosticsData
                ? diagnosticsData.smtp.ok
                  ? "ok"
                  : "error"
                : effectiveBotHealth.checks.delivery.status,
              detail: diagnosticsData
                ? diagnosticsData.smtp.detail
                : effectiveBotHealth.checks.delivery.detail,
            },
            {
              label: "Database / Penyimpanan (Upstash Redis)",
              status: diagnosticsData
                ? diagnosticsData.redis.ok
                  ? "ok"
                  : "error"
                : effectiveBotHealth.checks.redis.status,
              detail: diagnosticsData
                ? diagnosticsData.redis.detail
                : effectiveBotHealth.checks.redis.detail,
            },
            {
              label: "Scheduler Otomatis",
              status: effectiveBotHealth.checks.scheduler.status,
              detail: effectiveBotHealth.checks.scheduler.detail,
              actionLabel: "Panduan Cron",
              onAction: () => {
                setHealthDialogOpen(false);
                setCronGuideOpen(true);
              },
            },
          ];

          const hasAnyRowError =
            effectiveBotHealth.severity === "error" ||
            unifiedChecks.some((check) => check.status === "error");

          const modalHeaderMeta: {
            severity: "ok" | "warning" | "error";
            badgeLabel: string;
            subtitle: string;
          } = hasAnyRowError
            ? {
                severity: "error",
                badgeLabel: "Ada Gangguan",
                subtitle: "Ada layanan yang perlu dicek.",
              }
            : waModalState === "paused"
              ? {
                  severity: "warning",
                  badgeLabel: "WA Dijeda",
                  subtitle: "WA sedang dijeda (/bot off).",
                }
              : effectiveBotHealth.state === "scheduler_delayed" ||
                  effectiveBotHealth.checks.scheduler.status === "warning"
                ? {
                    severity: "warning",
                    badgeLabel: "Scheduler Lambat",
                    subtitle: "Ping scheduler melewati batas normal.",
                  }
                : effectiveBotHealth.severity === "warning"
                  ? {
                      severity: "warning",
                      badgeLabel: effectiveBotHealth.label,
                      subtitle: effectiveBotHealth.summary,
                    }
                  : {
                      severity: "ok",
                      badgeLabel: "Bot Aktif",
                      subtitle: "Semua layanan normal.",
                    };

          const modalBadgeClass =
            modalHeaderMeta.severity === "error"
              ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)] border-[var(--border-ink)] dark:border-[#F87171]/50"
              : modalHeaderMeta.severity === "warning"
                ? "bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)] border-[var(--border-ink)] dark:border-[#FBBF24]/50"
                : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)] border-[var(--border-ink)] dark:border-[#34D399]/50";

          const modalDotClass =
            modalHeaderMeta.severity === "error"
              ? "bg-[var(--pastel-red-fg)]"
              : modalHeaderMeta.severity === "warning"
                ? "bg-[var(--pastel-amber-fg)]"
                : "bg-[var(--pastel-green-fg)] animate-status-dot";

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="bot-health-dialog-title"
              className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
              onClick={(event) => {
                if (event.target === event.currentTarget) {
                  setHealthDialogOpen(false);
                }
              }}
            >
              <div className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]">
                <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
                  <div>
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-xs font-extrabold ${modalBadgeClass}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${modalDotClass}`} aria-hidden="true" />
                      <span>{modalHeaderMeta.badgeLabel}</span>
                    </div>
                    <h2
                      id="bot-health-dialog-title"
                      className="font-display mt-2 text-lg font-extrabold text-[var(--ink-primary)]"
                    >
                      Diagnosa Kesehatan Bot
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                      {modalHeaderMeta.subtitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Tutup diagnosa kesehatan bot"
                    onClick={() => setHealthDialogOpen(false)}
                    className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                  >
                    <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>

                <div
                  className="custom-scrollbar flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-5"
                  style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
                >
                  {unifiedChecks.map((check) => {
                    const dotColor =
                      check.status === "ok"
                        ? "bg-[var(--pastel-green-fg)]"
                        : check.status === "warning"
                          ? "bg-[var(--pastel-amber-fg)]"
                          : "bg-[var(--pastel-red-fg)]";
                    const rowBg =
                      check.status === "ok"
                        ? "bg-[var(--bg-canvas)]"
                        : check.status === "warning"
                          ? "bg-[var(--pastel-amber-bg)]"
                          : "bg-[var(--pastel-red-bg)]";
                    const badgeToneClass =
                      check.status === "ok"
                        ? "text-[var(--pastel-green-fg)]"
                        : check.status === "warning"
                          ? "text-[var(--pastel-amber-fg)]"
                          : "text-[var(--pastel-red-fg)]";
                    return (
                      <div
                        key={check.label}
                        className={`flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-3 ${rowBg}`}
                      >
                        <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <p className="text-xs font-extrabold text-[var(--ink-primary)]">{check.label}</p>
                            {check.badgeText ? (
                              <span
                                className={`rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2 py-0.5 text-[10px] font-extrabold ${badgeToneClass}`}
                              >
                                {check.badgeText}
                              </span>
                            ) : check.actionLabel && check.onAction ? (
                              <button
                                type="button"
                                onClick={check.onAction}
                                className="btn-secondary rounded-full px-2.5 py-1 text-[10px] font-bold"
                              >
                                {check.actionLabel}
                              </button>
                            ) : null}
                          </div>
                          <p className="mt-1 text-[11px] font-medium leading-relaxed text-[var(--ink-secondary)]">
                            {check.detail}
                          </p>
                        </div>
                      </div>
                    );
                  })}

                  <div className="flex flex-col gap-2 pt-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={healthCheckBusy || diagnosticsLoading}
                      onClick={() => void handleRunHealthCheck()}
                      className="btn-hero inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${healthCheckBusy || diagnosticsLoading ? "animate-spin" : ""}`}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <span>{healthCheckBusy || diagnosticsLoading ? "Mengecek..." : "Cek Ulang Semua"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={checkingNow}
                      onClick={() => void handleCheckNow()}
                      className="btn-secondary inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-xs font-bold disabled:opacity-50"
                    >
                      {checkingNow ? "Mengecek..." : "Evaluasi Jadwal"}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()
      ) : null}

      {/* Bottom Sheet / Modal: Hubungkan Scheduler Otomatis */}
      {cronGuideOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cron-guide-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setCronGuideOpen(false);
            }
          }}
        >
          <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
              <div>
                <h2 id="cron-guide-title" className="font-display text-lg font-extrabold text-[var(--ink-primary)]">
                  Hubungkan Scheduler Otomatis
                </h2>
                <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
                  Pilih <strong>cron-job.org</strong> (presisi 1-5 menit) atau <strong>GitHub Actions</strong>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup panduan cron"
                onClick={() => setCronGuideOpen(false)}
                className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div
              className="custom-scrollbar flex-1 space-y-3 overflow-y-auto overscroll-contain p-5 text-xs leading-relaxed text-[var(--ink-primary)]"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            >
              <div className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3.5">
                <p className="font-extrabold text-[var(--ink-primary)]">1. Endpoint Cron Server</p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="font-mono-num min-w-0 flex-1 overflow-x-auto rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-3 py-2 text-[11px] font-bold text-[var(--ink-primary)]">
                    {cronEndpointUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(cronEndpointUrl);
                      setCopiedCronUrl(true);
                      setTimeout(() => setCopiedCronUrl(false), 2000);
                    }}
                    className="btn-hero inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-extrabold"
                  >
                    <Copy className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>{copiedCronUrl ? "Tersalin!" : "Salin"}</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-3.5">
                <p className="font-extrabold text-[var(--ink-primary)]">2. Pengaturan di cron-job.org (Gratis, 1-5 Menit)</p>
                <p className="text-[var(--ink-secondary)]">
                  Method: <code className="font-mono-num font-bold text-[var(--ink-primary)]">POST</code> (atau <code className="font-mono-num font-bold text-[var(--ink-primary)]">GET</code>) · Interval: <strong className="text-[var(--ink-primary)]">Every 1 minute</strong> / <strong className="text-[var(--ink-primary)]">5 minutes</strong>
                </p>
                <p className="text-[var(--ink-secondary)]">
                  Header: <code className="font-mono-num font-bold text-[var(--ink-primary)]">Authorization: Bearer &lt;CRON_SECRET_VERCEL&gt;</code>
                </p>
                <p className="text-[var(--ink-secondary)]">
                  Body JSON (untuk POST): <code className="font-mono-num font-bold text-[var(--ink-primary)]">{`{"stage":"auto"}`}</code>
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-3.5">
                <p className="font-extrabold text-[var(--ink-primary)]">3. Alternatif GitHub Actions</p>
                <p className="text-[var(--ink-secondary)]">
                  Isi Repository Secrets <strong className="text-[var(--ink-primary)]">APP_URL</strong> &amp; <strong className="text-[var(--ink-primary)]">CRON_SECRET</strong> di GitHub, lalu aktifkan workflow <em>Daily Attendance Reminder Cron</em>.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setCronGuideOpen(false)}
                className="btn-secondary mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-full text-xs font-extrabold"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
