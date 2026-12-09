"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Ban,
  BellOff,
  Calendar,
  CalendarOff,
  Check,
  CheckCircle2,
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
  SlidersHorizontal,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ActivityLogsCard } from "@/components/dashboard/activity-logs-card";
import { AttendanceCalendarCard } from "@/components/dashboard/attendance-calendar-card";
import { BotSettingsCard } from "@/components/dashboard/bot-settings-card";
import { CustomMessageCard } from "@/components/dashboard/custom-message-card";
import { ManualTriggerModal } from "@/components/dashboard/manual-trigger-modal";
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
  status: "connected" | "pairing" | "disconnected" | "unconfigured" | "error";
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

function formatUptimeIndonesian(uptimeSec: number | null): string | null {
  if (uptimeSec === null || uptimeSec < 0) return null;
  const totalMinutes = Math.floor(uptimeSec / 60);
  if (totalMinutes < 1) return `${uptimeSec} dtk`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} mnt`;
  if (mins === 0) return `${hours} jam`;
  return `${hours} jam ${mins} mnt`;
}

const TIMELINE_META: Record<
  TimelineStageStatus,
  { label: string; className: string }
> = {
  sent: {
    label: "Terkirim",
    className: "border-[#1E293B] bg-[#DCFCE7] text-[#166534]",
  },
  waiting: {
    label: "Menunggu",
    className: "border-[#1E293B] bg-[#EFF6FF] text-[#1D4ED8]",
  },
  missed: {
    label: "Terlewat",
    className: "border-[#1E293B] bg-[#FEE2E2] text-[#991B1B]",
  },
  cancelled: {
    label: "Dibatalkan",
    className: "border-[#CBD5E1] bg-white text-[#64748B]",
  },
  paused: {
    label: "Dijeda",
    className: "border-[#1E293B] bg-[#FEF3C7] text-[#92400E]",
  },
  off_day: {
    label: "Libur",
    className: "border-[#1E293B] bg-[#DCFCE7] text-[#166534]",
  },
  disabled: {
    label: "Nonaktif",
    className: "border-[#CBD5E1] bg-[#F1F5F9] text-[#64748B]",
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

  const fetchWaStatus = useCallback(async () => {
    try {
      const response = await fetch("/api/whatsapp/status", { cache: "no-store" });
      const body = (await response.json()) as {
        ok: boolean;
        data?: WhatsAppDiagnosticsInfo;
      };
      if (response.ok && body.ok && body.data) {
        setWaGatewayStatus(body.data);
      }
    } catch {
      // Abaikan jika browser sedang offline; status akan ditangani oleh connectionState.
    }
  }, []);

  const fetchUnifiedDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      const response = await fetch("/api/health/diagnostics", { cache: "no-store" });
      const body = (await response.json()) as {
        ok: boolean;
        data?: UnifiedDiagnosticsData;
      };
      if (response.ok && body.ok && body.data) {
        setDiagnosticsData(body.data);
        setWaGatewayStatus(body.data.whatsapp);
        if (body.data.botHealth) {
          setLiveBotHealthOverride(body.data.botHealth);
        }
      }
    } catch {
      // Biarkan panel diagnosa tetap menampilkan data terakhir yang tersedia.
    } finally {
      setDiagnosticsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWaStatus();
  }, [fetchWaStatus, data.recipient.channel, data.recipient.whatsapp]);

  useEffect(() => {
    if (healthDialogOpen) {
      void fetchUnifiedDiagnostics();
    }
  }, [healthDialogOpen, fetchUnifiedDiagnostics]);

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
        fetch("/api/health/check", { method: "POST" }),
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
  const waDisconnected =
    usesWa && Boolean(data.recipient.whatsapp) && waGatewayStatus !== null && !waGatewayStatus.ok;
  const hasChannelIssue = missingWaNumber || waDisconnected;

  const primaryBadgeLabel = (() => {
    if (effectiveBotHealth.severity === "error") {
      return isTodayOff ? "Libur · Perlu Cek" : effectiveBotHealth.label;
    }
    if (effectiveBotHealth.severity === "warning") {
      return effectiveBotHealth.label;
    }
    if (missingWaNumber) {
      return isTodayOff ? "Libur · Nomor WA Kosong" : "Bot Aktif · Nomor WA Kosong";
    }
    if (waDisconnected) {
      return isTodayOff ? "Libur · WA Terputus" : "Bot Aktif · WA Terputus";
    }
    if (effectiveBotHealth.state === "holiday") {
      return "Libur · Sistem Sehat";
    }
    return "Bot Aktif · Sistem Sehat";
  })();

  const statusHighlightClass = isConfirmed
    ? "bg-[#DCFCE7] text-[#166534]"
    : isTodayOff
      ? "bg-[#DBEAFE] text-[#1D4ED8]"
      : pauseDraft
        ? "bg-[#FEF3C7] text-[#92400E]"
        : "bg-[#DBEAFE] text-[#1E293B]";

  const schedulerBadgeClass =
    effectiveBotHealth.severity === "error"
      ? "bg-[#FEE2E2] text-[#991B1B]"
      : effectiveBotHealth.severity === "warning" || hasChannelIssue
        ? "bg-[#FEF3C7] text-[#92400E]"
        : "bg-[#DCFCE7] text-[#166534]";

  const schedulerDotClass =
    effectiveBotHealth.severity === "error"
      ? "bg-[#991B1B]"
      : effectiveBotHealth.severity === "warning" || hasChannelIssue
        ? "bg-[#92400E]"
        : "bg-[#166534] animate-status-dot";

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
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[#1E293B] bg-[#FEF3C7] px-4 py-3 text-xs font-semibold leading-relaxed text-[#92400E]"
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
            <div className="flex h-full flex-col justify-between gap-4 lg:col-span-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full border-2 border-[#1E293B] bg-[#EFF6FF] px-3 py-1 text-xs font-bold text-[#1D4ED8]">
                  Untuk {data.recipient.name}
                </span>
                <span className="inline-flex items-center rounded-full border-2 border-[#1E293B] bg-white px-3 py-1 text-xs font-bold text-[#1E293B]">
                  Kanal: {channelBadgeLabel}
                </span>
              </div>

              <div className={`rounded-2xl border-2 border-[#1E293B] p-4 sm:p-5 ${statusHighlightClass}`}>
                <div className="flex items-start gap-3.5">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-white text-[#1E293B]">
                    {isConfirmed ? (
                      <CheckCircle2 className="h-6 w-6 text-[#166534]" strokeWidth={2.2} aria-hidden="true" />
                    ) : isTodayOff ? (
                      <CalendarOff className="h-6 w-6 text-[#1D4ED8]" strokeWidth={2.2} aria-hidden="true" />
                    ) : pauseDraft ? (
                      <PauseCircle className="h-6 w-6 text-[#92400E]" strokeWidth={2.2} aria-hidden="true" />
                    ) : (
                      <Clock className="h-6 w-6 text-[#3B82F6]" strokeWidth={2.2} aria-hidden="true" />
                    )}
                  </div>

                  <div className="min-w-0">
                    <h1
                      id="today-status-heading"
                      className="font-display text-[28px] font-extrabold leading-tight tracking-tight text-[#1E293B] sm:text-[34px]"
                    >
                      {isConfirmed
                        ? "Sudah Absen"
                        : isTodayOff
                          ? "Hari Ini Libur"
                          : "Belum Absen"}
                    </h1>
                    <p className="mt-1 text-xs font-semibold leading-relaxed text-[#1E293B]/85 sm:text-sm">
                      {data.attendance ? (
                        <>
                          Tercatat jam{" "}
                          <strong className="font-mono-num text-[#1E293B]">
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
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border-2 border-[#1E293B] bg-[#FAFBFD] px-3.5 py-2.5 text-xs">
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
                          ? "bg-[#166534]"
                          : isNext
                            ? "bg-[#3B82F6]"
                            : item.status === "missed"
                              ? "bg-[#991B1B]"
                              : "bg-[#CBD5E1]";
                      return (
                        <span
                          key={item.stage}
                          className={`h-2 w-4 rounded-full border border-[#1E293B] ${segClass}`}
                        />
                      );
                    })}
                  </span>
                  <span className="font-mono-num font-extrabold text-[#1E293B]">
                    {isConfirmed
                      ? "Beres hari ini"
                      : isTodayOff
                        ? "Lagi libur"
                        : `${sentStagesCount}/${enabledStagesCount} terkirim`}
                  </span>
                </div>

                <span className="hidden h-3.5 w-0.5 bg-[#CBD5E1] sm:inline-block" aria-hidden="true" />

                <span className="font-mono-num font-semibold text-[#64748B]">
                  {nextScheduleCountdownText}
                </span>

                <span className="hidden h-3.5 w-0.5 bg-[#CBD5E1] sm:inline-block" aria-hidden="true" />

                <button
                  type="button"
                  onClick={scrollToCustomMessage}
                  className="tactile-squish inline-flex items-center gap-1.5 font-bold text-[#1D4ED8] hover:underline"
                >
                  <span
                    className={`h-2 w-2 rounded-full border border-[#1E293B] ${
                      data.customMessage ? "bg-[#3B82F6]" : "bg-[#CBD5E1]"
                    }`}
                    aria-hidden="true"
                  />
                  {data.customMessage ? (
                    <span>
                      Catatan aktif ({data.customMessage.scope === "always" ? "Terus" : "Hari ini"})
                    </span>
                  ) : (
                    <span className="text-[#64748B]">Belum ada catatan</span>
                  )}
                </button>
              </div>
            </div>

            {/* Kolom Kanan: Rangkaian Pengingat Hari Ini */}
            <div className="flex flex-col justify-between space-y-2.5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#1E293B]">
                  Rangkaian Pengingat Hari Ini
                </span>
                {!isConfirmed && !isTodayOff && !pauseDraft && nextWaitingStage ? (
                  <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full border-2 border-[#1E293B] bg-[#DBEAFE] px-2.5 py-0.5 text-[11px] font-extrabold text-[#1D4ED8]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#1D4ED8]" aria-hidden="true" />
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
                      className={`flex h-full min-w-0 flex-col justify-between rounded-2xl border-2 border-[#1E293B] p-3 ${
                        isNextStage ? "bg-[#EFF6FF]" : "bg-[#FAFBFD]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-mono-num flex items-center gap-1.5 whitespace-nowrap text-sm font-extrabold text-[#1E293B]">
                          {isNextStage ? (
                            <span
                              className="h-2 w-2 shrink-0 rounded-full bg-[#3B82F6]"
                              aria-hidden="true"
                            />
                          ) : null}
                          <span>{item.scheduledTimeWib}</span>
                        </p>
                        <p className="mt-0.5 truncate whitespace-nowrap text-xs font-semibold text-[#64748B]">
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
                            (!data.recipient.whatsapp || (waGatewayStatus !== null && !waGatewayStatus.ok));
                          const waIssueTitle = !data.recipient.whatsapp
                            ? "Nomor WA belum diisi"
                            : "WA Gateway sedang terputus";

                          if (activeChannel === "whatsapp") {
                            return (
                              <span
                                title={waIssue ? waIssueTitle : "Pengingat dikirim via WhatsApp"}
                                className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold text-[#166534]"
                              >
                                <MessageCircle className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>WA</span>
                                {waIssue ? (
                                  <span
                                    className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#92400E]"
                                    aria-label={waIssueTitle}
                                  />
                                ) : null}
                              </span>
                            );
                          }

                          if (activeChannel === "both") {
                            return (
                              <>
                                <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1E293B]">
                                  <Mail className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                  <span>Email</span>
                                </span>
                                <span
                                  title={waIssue ? waIssueTitle : "WhatsApp aktif"}
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-[#DCFCE7] px-2 py-0.5 text-[10px] font-bold text-[#166534]"
                                >
                                  <MessageCircle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                  <span>WA</span>
                                  {waIssue ? (
                                    <span
                                      className="ml-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#92400E]"
                                      aria-label={waIssueTitle}
                                    />
                                  ) : null}
                                </span>
                                {hasIcs ? (
                                  <span
                                    title="Lampiran kalender .ics pada email"
                                    className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-full border border-[#1E293B] bg-[#DBEAFE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D4ED8]"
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
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1E293B]">
                                <Mail className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>Email</span>
                              </span>
                              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-[#DBEAFE] px-2 py-0.5 text-[10px] font-bold text-[#1D4ED8]">
                                <Calendar className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                                <span>.ics</span>
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#1E293B] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1E293B]">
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

          {statusFeedback ? (
            <div
              role={statusFeedback.type === "error" ? "alert" : "status"}
              className={`mt-4 flex items-start gap-2 rounded-2xl border-2 border-[#1E293B] px-3.5 py-2.5 text-sm font-semibold ${
                statusFeedback.type === "error"
                  ? "bg-[#FEE2E2] text-[#991B1B]"
                  : "bg-[#DCFCE7] text-[#166534]"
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
          <div className="mt-4 flex flex-col gap-2.5 border-t-2 border-[#1E293B] pt-4 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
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
                  className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1E293B] px-3.5 py-2 text-xs font-bold disabled:opacity-50 ${
                    isTodayOff
                      ? "bg-[#DBEAFE] text-[#1D4ED8]"
                      : todayOffStatus.overriddenActive
                        ? "bg-[#EFF6FF] text-[#1D4ED8]"
                        : "bg-white text-[#1E293B] hover:bg-[#EFF6FF]"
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
                  className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-full border-2 border-[#1E293B] px-3.5 py-2 text-xs font-bold disabled:opacity-50 ${
                    isTomorrowOff
                      ? "bg-[#DBEAFE] text-[#1D4ED8]"
                      : tomorrowOffStatus.overriddenActive
                        ? "bg-[#EFF6FF] text-[#1D4ED8]"
                        : "bg-white text-[#1E293B] hover:bg-[#EFF6FF]"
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
            <div className="mt-3 flex flex-col gap-2 rounded-2xl border-2 border-[#1E293B] bg-[#EFF6FF] p-3 sm:flex-row sm:items-center">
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

      {/* DARK ACCENT CARD (#141A33) — 1 Blok Kontras Tinggi untuk Status Scheduler & Koneksi */}
      <section
        aria-labelledby="scheduler-status-heading"
        className="stationery-dark-card p-5 sm:p-6"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1E293B] px-3 py-1 text-xs font-extrabold ${schedulerBadgeClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${schedulerDotClass}`} aria-hidden="true" />
                <span>{primaryBadgeLabel}</span>
              </span>
              {effectiveBotHealth.state === "scheduler_delayed" ||
              effectiveBotHealth.state === "scheduler_down" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-1 text-[11px] font-extrabold text-[#92400E]">
                  <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                  <span>Scheduler Perlu Dicek</span>
                </span>
              ) : null}
            </div>

            <div>
              <h2
                id="scheduler-status-heading"
                className="font-display text-lg font-extrabold text-white sm:text-xl"
              >
                Scheduler &amp; Koneksi Pengingat Otomatis
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-300 sm:text-sm">
                {effectiveBotHealth.checks.scheduler.detail}
              </p>
              {effectiveBotHealth.severity !== "ok" ? (
                <p className="mt-1 text-xs font-medium text-[#FEF3C7]">
                  {effectiveBotHealth.summary} {effectiveBotHealth.detail}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCronGuideOpen(true)}
              className="btn-hero inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
            >
              <SlidersHorizontal className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span>Panduan Cron</span>
            </button>

            <button
              type="button"
              onClick={() => setHealthDialogOpen(true)}
              aria-expanded={healthDialogOpen}
              className="tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border-2 border-white/25 bg-white/10 px-4 text-xs font-bold text-white hover:bg-white/20"
            >
              <Activity className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span>Diagnosa</span>
            </button>

            <button
              type="button"
              disabled={healthCheckBusy}
              onClick={() => void handleRunHealthCheck()}
              aria-label="Cek ulang koneksi sistem"
              className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-white/25 bg-white/10 text-white hover:bg-white/20 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${healthCheckBusy ? "animate-spin" : ""}`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>
          </div>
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
        waGatewayOk={waGatewayStatus?.ok ?? null}
        waGatewayLabel={waGatewayStatus?.label}
        defaultSenderName={data.senderName}
        isAlreadyConfirmed={isConfirmed}
        activeCustomMessage={data.customMessage?.message ?? null}
        icsConfig={data.icsConfig}
        onClose={() => setManualModalOpen(false)}
        onSent={onRefresh}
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
            className="flex min-h-[44px] items-start gap-2.5 rounded-2xl border-2 border-[#1E293B] bg-[#EFF6FF] p-3 text-xs font-medium leading-relaxed text-[#1E293B]"
          >
            <input
              id="reset-clear-locks"
              type="checkbox"
              checked={clearSentLocks}
              onChange={(event) => setClearSentLocks(event.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#3B82F6]"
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
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="bot-health-dialog-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 p-0 sm:items-center sm:p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setHealthDialogOpen(false);
            }
          }}
        >
          <div className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-2 border-[#1E293B] bg-white sm:rounded-[24px]">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[#1E293B] bg-white px-5 py-4">
              <div>
                <div className={`inline-flex items-center gap-1.5 rounded-full border-2 border-[#1E293B] px-2.5 py-0.5 text-xs font-extrabold ${schedulerBadgeClass}`}>
                  <span className={`h-2 w-2 rounded-full ${schedulerDotClass}`} aria-hidden="true" />
                  <span>{effectiveBotHealth.label}</span>
                </div>
                <h2 id="bot-health-dialog-title" className="font-display mt-2 text-lg font-extrabold text-[#1E293B]">
                  Diagnosa Kesehatan Bot
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  {effectiveBotHealth.summary}
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup diagnosa kesehatan bot"
                onClick={() => setHealthDialogOpen(false)}
                className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-[#FAFBFD] text-[#1E293B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div
              className="custom-scrollbar flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-5"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            >
              {(() => {
                const waInfo = diagnosticsData?.whatsapp ?? waGatewayStatus;
                const waUptime = formatUptimeIndonesian(waInfo?.uptimeSec ?? null);
                const waMetaParts: string[] = [];
                if (waUptime) waMetaParts.push(`Uptime: ${waUptime}`);
                if (typeof waInfo?.memoryMb === "number") waMetaParts.push(`RAM: ${waInfo.memoryMb} MB`);
                const waMetaSuffix = waMetaParts.length > 0 ? ` (${waMetaParts.join(" · ")})` : "";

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
                    status: diagnosticsLoading && !waInfo
                      ? "warning"
                      : waInfo?.ok
                        ? "ok"
                        : waInfo?.status === "unconfigured" || waInfo?.status === "pairing"
                          ? "warning"
                          : "error",
                    badgeText: diagnosticsLoading && !waInfo ? "Memeriksa..." : waInfo?.label ?? "Belum dicek",
                    detail: waInfo
                      ? `${waInfo.detail}${waMetaSuffix}${waInfo.lastError ? ` · Error: ${waInfo.lastError}` : ""}`
                      : "Lagi cek koneksi ke WhatsApp Gateway...",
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
                    label: "Scheduler Otomatis (cron-job.org)",
                    status: effectiveBotHealth.checks.scheduler.status,
                    detail: effectiveBotHealth.checks.scheduler.detail,
                    actionLabel: "Panduan Cron",
                    onAction: () => {
                      setHealthDialogOpen(false);
                      setCronGuideOpen(true);
                    },
                  },
                ];

                return unifiedChecks.map((check) => {
                  const dotColor =
                    check.status === "ok"
                      ? "bg-[#166534]"
                      : check.status === "warning"
                        ? "bg-[#92400E]"
                        : "bg-[#991B1B]";
                  const rowBg =
                    check.status === "ok"
                      ? "bg-[#FAFBFD]"
                      : check.status === "warning"
                        ? "bg-[#FEF3C7]/60"
                        : "bg-[#FEE2E2]/60";
                  return (
                    <div
                      key={check.label}
                      className={`flex items-start gap-2.5 rounded-2xl border-2 border-[#1E293B] px-3.5 py-3 ${rowBg}`}
                    >
                      <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${dotColor}`} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <p className="text-xs font-extrabold text-[#1E293B]">{check.label}</p>
                          {check.badgeText ? (
                            <span className="rounded-full border border-[#1E293B] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1E293B]">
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
                        <p className="mt-1 text-[11px] font-medium leading-relaxed text-[#64748B]">
                          {check.detail}
                        </p>
                      </div>
                    </div>
                  );
                });
              })()}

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
      ) : null}

      {/* Bottom Sheet / Modal: Hubungkan Scheduler Otomatis */}
      {cronGuideOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cron-guide-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 p-0 sm:items-center sm:p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setCronGuideOpen(false);
            }
          }}
        >
          <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border-2 border-[#1E293B] bg-white sm:rounded-[24px]">
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[#1E293B] bg-white px-5 py-4">
              <div>
                <h2 id="cron-guide-title" className="font-display text-lg font-extrabold text-[#1E293B]">
                  Hubungkan Scheduler Otomatis
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Pilih <strong>cron-job.org</strong> (presisi 1-5 menit) atau <strong>GitHub Actions</strong>.
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup panduan cron"
                onClick={() => setCronGuideOpen(false)}
                className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-[#FAFBFD] text-[#1E293B] hover:bg-[#EFF6FF]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div
              className="custom-scrollbar flex-1 space-y-3 overflow-y-auto overscroll-contain p-5 text-xs leading-relaxed text-[#1E293B]"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
            >
              <div className="rounded-2xl border-2 border-[#1E293B] bg-[#EFF6FF] p-3.5">
                <p className="font-extrabold text-[#1E293B]">1. Endpoint Cron Server</p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="font-mono-num min-w-0 flex-1 overflow-x-auto rounded-xl border-2 border-[#1E293B] bg-white px-3 py-2 text-[11px] font-bold text-[#1E293B]">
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

              <div className="space-y-1.5 rounded-2xl border-2 border-[#1E293B] bg-[#FAFBFD] p-3.5">
                <p className="font-extrabold text-[#1E293B]">2. Pengaturan di cron-job.org (Gratis, 1-5 Menit)</p>
                <p className="text-[#64748B]">
                  Method: <code className="font-mono-num font-bold text-[#1E293B]">POST</code> (atau <code className="font-mono-num font-bold text-[#1E293B]">GET</code>) · Interval: <strong className="text-[#1E293B]">Every 1 minute</strong> / <strong className="text-[#1E293B]">5 minutes</strong>
                </p>
                <p className="text-[#64748B]">
                  Header: <code className="font-mono-num font-bold text-[#1E293B]">Authorization: Bearer &lt;CRON_SECRET_VERCEL&gt;</code>
                </p>
                <p className="text-[#64748B]">
                  Body JSON (untuk POST): <code className="font-mono-num font-bold text-[#1E293B]">{`{"stage":"auto"}`}</code>
                </p>
              </div>

              <div className="space-y-1 rounded-2xl border-2 border-[#1E293B] bg-[#FAFBFD] p-3.5">
                <p className="font-extrabold text-[#1E293B]">3. Alternatif GitHub Actions</p>
                <p className="text-[#64748B]">
                  Isi Repository Secrets <strong className="text-[#1E293B]">APP_URL</strong> &amp; <strong className="text-[#1E293B]">CRON_SECRET</strong> di GitHub, lalu aktifkan workflow <em>Daily Attendance Reminder Cron</em>.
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
