"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  MessageCircle,
  Send,
  UserRound,
} from "lucide-react";
import { TimePicker24h } from "@/components/ui/time-picker-24h";
import { addMinutesToHmTime, hmTimeToMinutes } from "@/lib/timezone";
import type {
  ActiveRecipientConfig,
  AttendanceIcsConfig,
  AttendanceScheduleConfig,
  AttendanceStage,
  IcsAlarmBeforeMinutes,
  IcsDurationMinutes,
  IcsStartOffsetMinutes,
  NotificationChannel,
} from "@/lib/types";

interface BotSettingsCardProps {
  recipient: ActiveRecipientConfig;
  senderName: string;
  schedule: AttendanceScheduleConfig;
  icsConfig: AttendanceIcsConfig;
  partnerBotEnabled: boolean;
  onRecipientUpdated: (next: ActiveRecipientConfig) => Promise<void>;
  onConfigChanged: () => Promise<void>;
}

const DEFAULT_WA_TEST_MESSAGE =
  "Tes koneksi berhasil, WhatsApp sudah aktif dan siap kirim.";

function normalizeWaPreview(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return `62${digits.slice(1)}`;
  if (digits.startsWith("8")) return `62${digits}`;
  return digits;
}

function isValidWaNormalized(normalized: string): boolean {
  return /^628\d{7,12}$/.test(normalized);
}

const ICS_START_OFFSETS: IcsStartOffsetMinutes[] = [10, 15, 20, 30, 45, 60];
const ICS_DURATIONS: IcsDurationMinutes[] = [15, 30, 60];
const ICS_ALARMS: IcsAlarmBeforeMinutes[] = [0, 5, 10, 15, 30];

type SettingsSubTab = "identity" | "schedule" | "test_wa";

const STAGE_ROWS: Array<{ stage: AttendanceStage; title: string }> = [
  { stage: "morning", title: "Pagi + Kalender" },
  { stage: "afternoon", title: "Cek Siang / Sore" },
  { stage: "urgent", title: "Urgent + Eskalasi" },
];

function validateScheduleOrder(draft: {
  morning: { enabled: boolean; time: string };
  afternoon: { enabled: boolean; time: string };
  urgent: { enabled: boolean; time: string };
}): string | null {
  if (!draft.morning.enabled && !draft.afternoon.enabled && !draft.urgent.enabled) {
    return "Minimal satu tahap pengingat harus aktif ya.";
  }

  const m = hmTimeToMinutes(draft.morning.time);
  const a = hmTimeToMinutes(draft.afternoon.time);
  const u = hmTimeToMinutes(draft.urgent.time);

  if (draft.morning.enabled && draft.afternoon.enabled && m >= a) {
    return "Jam Pagi harus lebih awal dari jam Sore.";
  }
  if (draft.afternoon.enabled && draft.urgent.enabled && a >= u) {
    return "Jam Sore harus lebih awal dari jam Urgent.";
  }
  if (draft.morning.enabled && draft.urgent.enabled && m >= u) {
    return "Jam Pagi harus lebih awal dari jam Urgent.";
  }

  return null;
}

export function BotSettingsCard({
  recipient,
  senderName,
  schedule,
  icsConfig,
  partnerBotEnabled,
  onRecipientUpdated,
  onConfigChanged,
}: BotSettingsCardProps) {
  const [subTab, setSubTab] = useState<SettingsSubTab>("identity");
  const [togglingPartnerBot, setTogglingPartnerBot] = useState(false);

  const [name, setName] = useState(recipient.name);
  const [email, setEmail] = useState(recipient.email);
  const [whatsapp, setWhatsapp] = useState(recipient.whatsapp ?? "");
  const [channel, setChannel] = useState<NotificationChannel>(recipient.channel ?? "email");
  const [recipientDirty, setRecipientDirty] = useState(false);

  const [waTestMessage, setWaTestMessage] = useState(DEFAULT_WA_TEST_MESSAGE);
  const [testingWaSend, setTestingWaSend] = useState(false);
  const [waTestFeedback, setWaTestFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [senderDraft, setSenderDraft] = useState(senderName);
  const [senderDirty, setSenderDirty] = useState(false);
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [identityFeedback, setIdentityFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [scheduleDraft, setScheduleDraft] = useState({
    morning: { ...schedule.morning },
    afternoon: { ...schedule.afternoon },
    urgent: { ...schedule.urgent },
  });
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleFeedback, setScheduleFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [icsOpen, setIcsOpen] = useState(false);
  const [icsDraft, setIcsDraft] = useState(() => ({
    enabledStages: { ...icsConfig.enabledStages },
    manualIncludeIcs: icsConfig.manualIncludeIcs,
    startOffsetMinutes: icsConfig.startOffsetMinutes,
    durationMinutes: icsConfig.durationMinutes,
    alarmBeforeMinutes: icsConfig.alarmBeforeMinutes,
  }));
  const [icsDirty, setIcsDirty] = useState(false);
  const [savingIcs, setSavingIcs] = useState(false);
  const [icsFeedback, setIcsFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!recipientDirty) {
      setName(recipient.name);
      setEmail(recipient.email);
      setWhatsapp(recipient.whatsapp ?? "");
      setChannel(recipient.channel ?? "email");
    }
  }, [recipient.name, recipient.email, recipient.whatsapp, recipient.channel, recipientDirty]);

  useEffect(() => {
    if (!senderDirty) {
      setSenderDraft(senderName);
    }
  }, [senderName, senderDirty]);

  useEffect(() => {
    if (!scheduleDirty) {
      setScheduleDraft({
        morning: { enabled: schedule.morning.enabled, time: schedule.morning.time },
        afternoon: { enabled: schedule.afternoon.enabled, time: schedule.afternoon.time },
        urgent: { enabled: schedule.urgent.enabled, time: schedule.urgent.time },
      });
    }
  }, [
    schedule.morning.enabled,
    schedule.morning.time,
    schedule.afternoon.enabled,
    schedule.afternoon.time,
    schedule.urgent.enabled,
    schedule.urgent.time,
    schedule.updatedAt,
    scheduleDirty,
  ]);

  const scheduleValidationError = useMemo(
    () => validateScheduleOrder(scheduleDraft),
    [scheduleDraft],
  );

  useEffect(() => {
    if (!icsDirty) {
      setIcsDraft({
        enabledStages: {
          morning: icsConfig.enabledStages.morning,
          afternoon: icsConfig.enabledStages.afternoon,
          urgent: icsConfig.enabledStages.urgent,
        },
        manualIncludeIcs: icsConfig.manualIncludeIcs,
        startOffsetMinutes: icsConfig.startOffsetMinutes,
        durationMinutes: icsConfig.durationMinutes,
        alarmBeforeMinutes: icsConfig.alarmBeforeMinutes,
      });
    }
  }, [
    icsConfig.enabledStages.morning,
    icsConfig.enabledStages.afternoon,
    icsConfig.enabledStages.urgent,
    icsConfig.manualIncludeIcs,
    icsConfig.startOffsetMinutes,
    icsConfig.durationMinutes,
    icsConfig.alarmBeforeMinutes,
    icsDirty,
  ]);

  const icsBufferMinutes = icsDraft.startOffsetMinutes - icsDraft.alarmBeforeMinutes;
  const icsValidationError =
    icsBufferMinutes < 5
      ? "Jeda antara waktu kirim dan bunyi alarm minimal 5 menit biar notifikasi Google Calendar sempat masuk di HP."
      : null;

  const icsHeaderSummary = useMemo(() => {
    const activeNames: string[] = [];
    if (icsDraft.enabledStages.morning) activeNames.push("Pagi");
    if (icsDraft.enabledStages.afternoon) activeNames.push("Siang/Sore");
    if (icsDraft.enabledStages.urgent) activeNames.push("Urgent");
    const stageText = activeNames.length > 0 ? activeNames.join("+") : "Off";
    const alarmText =
      icsDraft.alarmBeforeMinutes === 0 ? "Alarm 0m" : `Alarm -${icsDraft.alarmBeforeMinutes}m`;
    return `${stageText} · +${icsDraft.startOffsetMinutes}m · ${alarmText}`;
  }, [icsDraft]);

  const icsSimulationText = useMemo(() => {
    const firstActiveTime =
      (scheduleDraft.morning.enabled && scheduleDraft.morning.time) ||
      (scheduleDraft.afternoon.enabled && scheduleDraft.afternoon.time) ||
      (scheduleDraft.urgent.enabled && scheduleDraft.urgent.time) ||
      "09:00";
    const eventStart = addMinutesToHmTime(firstActiveTime, icsDraft.startOffsetMinutes);
    const eventEnd = addMinutesToHmTime(eventStart, icsDraft.durationMinutes);
    const alarmTime = addMinutesToHmTime(eventStart, -icsDraft.alarmBeforeMinutes);
    return `Simulasi: Kirim ${firstActiveTime} -> Acara ${eventStart}-${eventEnd} WIB -> Notif ~${alarmTime} WIB (buffer ${icsBufferMinutes} mnt)`;
  }, [scheduleDraft, icsDraft, icsBufferMinutes]);

  async function handleSaveIcsConfig() {
    if (icsValidationError) return;
    setSavingIcs(true);
    setIcsFeedback(null);

    try {
      const response = await fetch("/api/attendance/ics-config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(icsDraft),
      });
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: AttendanceIcsConfig;
      };
      if (!response.ok || !body.ok || !body.data) {
        setIcsFeedback({
          type: "error",
          text: body.message ?? "Gagal menyimpan pengaturan kalender .ics.",
        });
        return;
      }

      setIcsDirty(false);
      setIcsFeedback({
        type: "success",
        text: body.message ?? "Pengaturan .ics udah kesimpan!",
      });
      await onConfigChanged();
    } catch {
      setIcsFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan pengaturan .ics.",
      });
    } finally {
      setSavingIcs(false);
    }
  }

  async function handleSaveIdentity(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedSender = senderDraft.trim();
    const trimmedEmail = email.trim();
    const trimmedWa = whatsapp.trim();
    const normalizedWa = normalizeWaPreview(trimmedWa);

    if (!trimmedName) {
      setIdentityFeedback({
        type: "error",
        text: "Nama pasangan wajib diisi ya.",
      });
      return;
    }

    if (!trimmedSender) {
      setIdentityFeedback({
        type: "error",
        text: "Nama pengirim wajib diisi ya.",
      });
      return;
    }

    if ((channel === "whatsapp" || channel === "both") && !trimmedWa) {
      setIdentityFeedback({
        type: "error",
        text: "Isi nomor WhatsApp dulu kalau kanal WhatsApp atau Keduanya dipilih.",
      });
      return;
    }

    if (trimmedWa && !isValidWaNormalized(normalizedWa)) {
      setIdentityFeedback({
        type: "error",
        text: "Format nomor WhatsApp belum valid. Pakai awalan 08xxx atau 628xxx (10-15 digit).",
      });
      return;
    }

    setSavingIdentity(true);
    setIdentityFeedback(null);

    try {
      const [recipientRes, senderRes] = await Promise.all([
        fetch("/api/attendance/recipient", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: trimmedName,
            email: trimmedEmail,
            whatsapp: trimmedWa,
            channel,
          }),
        }),
        fetch("/api/attendance/sender", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmedSender }),
        }),
      ]);

      const [recipientBody, senderBody] = (await Promise.all([
        recipientRes.json(),
        senderRes.json(),
      ])) as [
        { ok: boolean; message?: string; data?: ActiveRecipientConfig },
        { ok: boolean; message?: string },
      ];

      if (!recipientRes.ok || !recipientBody.ok || !recipientBody.data) {
        setIdentityFeedback({
          type: "error",
          text: recipientBody.message ?? "Gagal menyimpan identitas penerima.",
        });
        return;
      }

      if (!senderRes.ok || !senderBody.ok) {
        setIdentityFeedback({
          type: "error",
          text: senderBody.message ?? "Penerima tersimpan, tapi gagal menyimpan nama pengirim.",
        });
        await onRecipientUpdated(recipientBody.data);
        return;
      }

      setName(recipientBody.data.name);
      setEmail(recipientBody.data.email);
      setWhatsapp(recipientBody.data.whatsapp ?? "");
      setChannel(recipientBody.data.channel ?? "email");
      setSenderDraft(trimmedSender);
      setRecipientDirty(false);
      setSenderDirty(false);
      setIdentityFeedback({
        type: "success",
        text: "Identitas penerima & pengirim udah kesimpan!",
      });
      await onRecipientUpdated(recipientBody.data);
    } catch {
      setIdentityFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan identitas.",
      });
    } finally {
      setSavingIdentity(false);
    }
  }

  async function handleTestWhatsApp() {
    const rawTarget = whatsapp.trim() || recipient.whatsapp || "";
    const normalizedTarget = normalizeWaPreview(rawTarget);
    if (!normalizedTarget) {
      setWaTestFeedback({
        type: "error",
        text: "Isi nomor WhatsApp dulu di tab Identitas (contoh: 081234567890).",
      });
      return;
    }

    if (!isValidWaNormalized(normalizedTarget)) {
      setWaTestFeedback({
        type: "error",
        text: "Format nomor WhatsApp belum valid (pakai awalan 08xxx atau 628xxx, 10-15 digit).",
      });
      return;
    }

    setTestingWaSend(true);
    setWaTestFeedback(null);

    try {
      const response = await fetch("/api/whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: normalizedTarget,
          message: waTestMessage.trim() || undefined,
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
      };

      if (!response.ok || !body.ok) {
        setWaTestFeedback({
          type: "error",
          text: body.message ?? "Gagal mengirim pesan tes WhatsApp.",
        });
        return;
      }

      setWaTestFeedback({
        type: "success",
        text: body.message ?? `Pesan tes WhatsApp terkirim ke ${normalizedTarget}!`,
      });
      await onConfigChanged();
    } catch {
      setWaTestFeedback({
        type: "error",
        text: "Koneksi gagal saat mengirim pesan tes WhatsApp.",
      });
    } finally {
      setTestingWaSend(false);
    }
  }

  async function handleSaveSchedule(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scheduleValidationError) return;

    setSavingSchedule(true);
    setScheduleFeedback(null);

    try {
      const response = await fetch("/api/attendance/schedule", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(scheduleDraft),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setScheduleFeedback({
          type: "error",
          text: body.message ?? "Gagal menyimpan jadwal.",
        });
        return;
      }

      setScheduleDirty(false);
      setScheduleFeedback({
        type: "success",
        text: body.message ?? "Jam kirim udah kesimpan!",
      });
      await onConfigChanged();
    } catch {
      setScheduleFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan jadwal.",
      });
    } finally {
      setSavingSchedule(false);
    }
  }

  return (
    <section
      aria-labelledby="bot-settings-heading"
      className="stationery-card flex h-full min-w-0 flex-col overflow-hidden p-4 sm:p-6"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="bot-settings-heading"
            className="font-display text-lg font-extrabold text-[var(--ink-primary)]"
          >
            Pengaturan Bot
          </h2>
          <span className="font-mono-num rounded-full border border-[var(--border-ink)] bg-[var(--bg-canvas)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--ink-secondary)]">
            WIB
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Sub-tab pengaturan bot"
          className="grid w-full grid-cols-3 gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "identity"}
            onClick={() => setSubTab("identity")}
            className={`tactile-squish inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-extrabold sm:px-3 ${
              subTab === "identity"
                ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <UserRound className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="truncate">Identitas</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === "schedule"}
            onClick={() => setSubTab("schedule")}
            className={`tactile-squish inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-extrabold sm:px-3 ${
              subTab === "schedule"
                ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="truncate">Jam Kirim</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === "test_wa"}
            onClick={() => setSubTab("test_wa")}
            className={`tactile-squish inline-flex min-h-[40px] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-extrabold sm:px-3 ${
              subTab === "test_wa"
                ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <MessageCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span className="truncate">Tes WA</span>
          </button>
        </div>
      </div>

      {subTab === "identity" ? (
        <form onSubmit={handleSaveIdentity} className="mt-4 space-y-3.5" noValidate>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-recipient-name"
                className="block text-xs font-bold text-[var(--ink-primary)]"
              >
                Nama Pasangan
              </label>
              <input
                id="settings-recipient-name"
                type="text"
                required
                maxLength={60}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setRecipientDirty(true);
                  if (identityFeedback) setIdentityFeedback(null);
                }}
                placeholder="Nama panggilan pasangan"
                className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3.5 text-base sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="settings-sender-name"
                className="block text-xs font-bold text-[var(--ink-primary)]"
              >
                Nama Pengirim
              </label>
              <input
                id="settings-sender-name"
                type="text"
                required
                maxLength={60}
                value={senderDraft}
                onChange={(event) => {
                  setSenderDraft(event.target.value);
                  setSenderDirty(true);
                  if (identityFeedback) setIdentityFeedback(null);
                }}
                placeholder="Nama pengirim pengingat"
                className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3.5 text-base sm:text-sm"
              />
              <p className="mt-1 text-[11px] font-medium text-[var(--ink-secondary)]">
                Tampil di Pengingat Absen &amp; Date Itinerary
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="settings-recipient-email"
                className="block text-xs font-bold text-[var(--ink-primary)]"
              >
                Email Pasangan
              </label>
              <input
                id="settings-recipient-email"
                type="email"
                required
                maxLength={160}
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  setRecipientDirty(true);
                  if (identityFeedback) setIdentityFeedback(null);
                }}
                placeholder="nama@email.com"
                className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3.5 text-base sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="settings-recipient-whatsapp"
                className="block text-xs font-bold text-[var(--ink-primary)]"
              >
                Nomor WhatsApp <span className="font-medium text-[var(--ink-secondary)]">(Opsional)</span>
              </label>
              <input
                id="settings-recipient-whatsapp"
                type="tel"
                inputMode="numeric"
                maxLength={30}
                value={whatsapp}
                onChange={(event) => {
                  setWhatsapp(event.target.value);
                  setRecipientDirty(true);
                  if (identityFeedback) setIdentityFeedback(null);
                  if (waTestFeedback) setWaTestFeedback(null);
                }}
                placeholder="08xxxxxxxxxx atau 628xxxxxxxxxx"
                className="stationery-input font-mono-num mt-1 min-h-[44px] w-full min-w-0 px-3.5 text-base sm:text-sm"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-bold text-[var(--ink-primary)]">
              Kanal Pengiriman Pengingat
            </span>
            <div
              role="radiogroup"
              aria-label="Kanal pengiriman pengingat"
              className="mt-1.5 grid min-h-[46px] w-full grid-cols-3 gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1"
            >
              {(
                [
                  { value: "email", label: "Email" },
                  { value: "whatsapp", label: "WhatsApp" },
                  { value: "both", label: "Keduanya" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={channel === option.value}
                  onClick={() => {
                    setChannel(option.value);
                    setRecipientDirty(true);
                    if (identityFeedback) setIdentityFeedback(null);
                  }}
                  className={`tactile-squish rounded-full px-2 text-xs font-extrabold ${
                    channel === option.value
                      ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                      : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <p className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink-secondary)]">
            Dari <strong className="text-[var(--ink-primary)]">{senderDraft.trim() || "Pengirim"}</strong>{" "}
            untuk <strong className="text-[var(--ink-primary)]">{name.trim() || "Pasangan"}</strong> · sinkron ke Date Itinerary
          </p>

          {identityFeedback ? (
            <div
              role={identityFeedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-xs font-bold ${
                identityFeedback.type === "error"
                  ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                  : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              }`}
            >
              {identityFeedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{identityFeedback.text}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={savingIdentity}
            className="btn-hero inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-5 text-sm font-extrabold disabled:opacity-60 sm:w-auto"
          >
            {savingIdentity ? "Menyimpan..." : "Simpan Identitas"}
          </button>

          <div className="flex items-center justify-between gap-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3.5 py-3">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--ink-primary)]">
                Auto-Reply Chat WA (Pasangan)
              </p>
              <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-[var(--ink-secondary)]">
                Kalau dimatikan, pasangan bisa chat biasa ke nomor bot tanpa memicu perintah otomatis. Pengingat absen harian tetap jalan.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={partnerBotEnabled}
              aria-label="Toggle Auto-Reply Chat WA Pasangan"
              disabled={togglingPartnerBot}
              onClick={async () => {
                setTogglingPartnerBot(true);
                try {
                  const res = await fetch("/api/whatsapp/bot-toggle", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ enabled: !partnerBotEnabled }),
                  });
                  if (res.ok) {
                    await onConfigChanged();
                  }
                } finally {
                  setTogglingPartnerBot(false);
                }
              }}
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
        </form>
      ) : subTab === "test_wa" ? (
        <div className="mt-4 space-y-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-4">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-4 w-4 shrink-0 text-[var(--hero-dark)]" strokeWidth={2} aria-hidden="true" />
            <span className="text-xs font-extrabold text-[var(--ink-primary)]">
              Uji Coba Bot WhatsApp
            </span>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="wa-test-custom-message"
                className="text-xs font-bold text-[var(--ink-secondary)]"
              >
                Pesan Tes Custom
              </label>
              <div className="flex items-center gap-2.5">
                {waTestMessage !== DEFAULT_WA_TEST_MESSAGE ? (
                  <button
                    type="button"
                    onClick={() => setWaTestMessage(DEFAULT_WA_TEST_MESSAGE)}
                    className="text-xs font-bold text-[var(--hero-dark)] hover:underline"
                  >
                    Reset Default
                  </button>
                ) : null}
                <span className="font-mono-num text-[11px] font-semibold text-[var(--ink-secondary)]">
                  {waTestMessage.length}/1000
                </span>
              </div>
            </div>

            <textarea
              id="wa-test-custom-message"
              rows={3}
              maxLength={1000}
              value={waTestMessage}
              onChange={(event) => {
                setWaTestMessage(event.target.value);
                if (waTestFeedback) setWaTestFeedback(null);
              }}
              placeholder={DEFAULT_WA_TEST_MESSAGE}
              className="stationery-input mt-1.5 w-full px-3.5 py-2.5 text-sm leading-relaxed"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {(() => {
              const rawTarget = whatsapp.trim() || recipient.whatsapp || "";
              const preview = normalizeWaPreview(rawTarget);
              return preview ? (
                <span className="font-mono-num text-xs font-medium text-[var(--ink-secondary)]">
                  Dikirim ke: <strong className="text-[var(--ink-primary)]">{preview}</strong>
                </span>
              ) : (
                <span className="text-xs font-bold text-[var(--pastel-amber-fg)]">
                  Nomor WhatsApp belum diisi.{" "}
                  <button
                    type="button"
                    onClick={() => setSubTab("identity")}
                    className="underline"
                  >
                    Isi di tab Identitas
                  </button>
                </span>
              );
            })()}

            <button
              type="button"
              onClick={() => void handleTestWhatsApp()}
              disabled={testingWaSend}
              className="btn-hero inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>{testingWaSend ? "Mengirim..." : "Tes Kirim WA"}</span>
            </button>
          </div>

          {waTestFeedback ? (
            <div
              role={waTestFeedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-xs font-bold ${
                waTestFeedback.type === "error"
                  ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                  : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              }`}
            >
              {waTestFeedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{waTestFeedback.text}</span>
            </div>
          ) : null}
        </div>
      ) : subTab === "schedule" ? (
        <form onSubmit={handleSaveSchedule} className="mt-4 space-y-2.5" noValidate>
          {STAGE_ROWS.map((row) => {
            const cfg = scheduleDraft[row.stage];

            return (
              <div
                key={row.stage}
                className={`flex flex-col gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] p-3.5 transition-colors ${
                  cfg.enabled ? "bg-[var(--bg-canvas)]" : "bg-[var(--surface-muted)] opacity-75"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-extrabold text-[var(--ink-primary)] sm:text-sm">
                      {row.title}
                    </span>
                    <span
                      className={`shrink-0 rounded-full border border-[var(--border-ink)] px-2 py-0.5 text-[10px] font-extrabold ${
                        cfg.enabled
                          ? "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
                          : "bg-[var(--surface-white)] text-[var(--ink-secondary)]"
                      }`}
                    >
                      {cfg.enabled ? "Aktif" : "Off"}
                    </span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={cfg.enabled}
                    aria-label={`Aktifkan ${row.title}`}
                    disabled={savingSchedule}
                    onClick={() => {
                      setScheduleDraft((prev) => ({
                        ...prev,
                        [row.stage]: { ...prev[row.stage], enabled: !cfg.enabled },
                      }));
                      setScheduleDirty(true);
                      if (scheduleFeedback) setScheduleFeedback(null);
                    }}
                    className={`tactile-squish relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border-2 border-[var(--border-ink)] transition-colors disabled:opacity-50 ${
                      cfg.enabled ? "bg-[var(--hero)]" : "bg-[var(--border-dashed)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full border-2 border-[var(--border-ink)] bg-white transition-transform ${
                        cfg.enabled ? "translate-x-7" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div className="w-full min-w-0">
                  <label htmlFor={`settings-time-${row.stage}`} className="sr-only">
                    Jam WIB untuk {row.title}
                  </label>
                  <TimePicker24h
                    id={`settings-time-${row.stage}`}
                    value={cfg.time}
                    disabled={!cfg.enabled || savingSchedule}
                    onChange={(nextHm) => {
                      setScheduleDraft((prev) => ({
                        ...prev,
                        [row.stage]: { ...prev[row.stage], time: nextHm },
                      }));
                      setScheduleDirty(true);
                      if (scheduleFeedback) setScheduleFeedback(null);
                    }}
                    ariaLabel={`Jam ${row.title}`}
                    className="w-full min-w-0"
                  />
                </div>
              </div>
            );
          })}

          <p className="text-[11px] font-medium leading-relaxed text-[var(--ink-secondary)]">
            Ketik langsung format 24 jam (<span className="font-mono-num font-bold text-[var(--ink-primary)]">00:00</span> sampai <span className="font-mono-num font-bold text-[var(--ink-primary)]">23:59</span> WIB) atau klik ikon jam. Urutan wajib Pagi &lt; Sore &lt; Urgent.
          </p>

          {scheduleValidationError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] px-3.5 py-2.5 text-xs font-bold text-[var(--pastel-red-fg)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>{scheduleValidationError}</span>
            </div>
          ) : null}

          {scheduleFeedback ? (
            <div
              role={scheduleFeedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-xs font-bold ${
                scheduleFeedback.type === "error"
                  ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                  : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
              }`}
            >
              {scheduleFeedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>{scheduleFeedback.text}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={savingSchedule || Boolean(scheduleValidationError)}
            className="btn-hero inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-5 text-sm font-extrabold disabled:opacity-50 sm:w-auto"
          >
            {savingSchedule ? "Menyimpan..." : "Simpan Jadwal"}
          </button>

          <div className="mt-4 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-3.5">
            <button
              type="button"
              aria-expanded={icsOpen}
              onClick={() => setIcsOpen((prev) => !prev)}
              className="tactile-squish flex min-h-[40px] w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--hero-dark)]">
                  <Calendar className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[var(--ink-primary)]">Undangan Kalender (.ics)</p>
                  <p className="font-mono-num truncate text-[11px] font-semibold text-[var(--ink-secondary)]">
                    {icsHeaderSummary}
                  </p>
                </div>
              </div>
              {icsOpen ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-[var(--ink-primary)]" strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-[var(--ink-primary)]" strokeWidth={2.2} aria-hidden="true" />
              )}
            </button>

            {icsOpen ? (
              <div className="mt-3.5 space-y-3 border-t-2 border-[var(--border-ink)] pt-3.5">
                <div>
                  <span className="block text-xs font-bold text-[var(--ink-primary)]">
                    Sertakan .ics pada tahap:
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(
                      [
                        { key: "morning", label: "Pagi" },
                        { key: "afternoon", label: "Siang/Sore" },
                        { key: "urgent", label: "Urgent" },
                      ] as const
                    ).map((item) => {
                      const active = icsDraft.enabledStages[item.key];
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => {
                            setIcsDraft((prev) => ({
                              ...prev,
                              enabledStages: {
                                ...prev.enabledStages,
                                [item.key]: !active,
                              },
                            }));
                            setIcsDirty(true);
                            if (icsFeedback) setIcsFeedback(null);
                          }}
                          className={`tactile-squish min-h-[40px] rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-bold ${
                            active
                              ? "bg-[var(--hero)] text-white"
                              : "bg-[var(--surface-white)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={() => {
                        setIcsDraft((prev) => ({
                          ...prev,
                          manualIncludeIcs: !prev.manualIncludeIcs,
                        }));
                        setIcsDirty(true);
                        if (icsFeedback) setIcsFeedback(null);
                      }}
                      className={`tactile-squish min-h-[40px] rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-bold ${
                        icsDraft.manualIncludeIcs
                          ? "bg-[var(--hero)] text-white"
                          : "bg-[var(--surface-white)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      Kirim Manual
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="ics-start-offset"
                      className="block text-[11px] font-bold text-[var(--ink-primary)]"
                    >
                      Mulai (stlh kirim)
                    </label>
                    <select
                      id="ics-start-offset"
                      value={icsDraft.startOffsetMinutes}
                      onChange={(event) => {
                        const nextOffset = Number(event.target.value) as IcsStartOffsetMinutes;
                        setIcsDraft((prev) => {
                          let nextAlarm = prev.alarmBeforeMinutes;
                          if (nextOffset - nextAlarm < 5) {
                            nextAlarm = nextOffset >= 10 ? 5 : 0;
                          }
                          return {
                            ...prev,
                            startOffsetMinutes: nextOffset,
                            alarmBeforeMinutes: nextAlarm,
                          };
                        });
                        setIcsDirty(true);
                        if (icsFeedback) setIcsFeedback(null);
                      }}
                      className="stationery-input mt-1 min-h-[44px] w-full px-2.5 text-base font-semibold sm:text-xs"
                    >
                      {ICS_START_OFFSETS.map((m) => (
                        <option key={m} value={m}>
                          +{m} mnt
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="ics-duration"
                      className="block text-[11px] font-bold text-[var(--ink-primary)]"
                    >
                      Durasi
                    </label>
                    <select
                      id="ics-duration"
                      value={icsDraft.durationMinutes}
                      onChange={(event) => {
                        setIcsDraft((prev) => ({
                          ...prev,
                          durationMinutes: Number(event.target.value) as IcsDurationMinutes,
                        }));
                        setIcsDirty(true);
                        if (icsFeedback) setIcsFeedback(null);
                      }}
                      className="stationery-input mt-1 min-h-[44px] w-full px-2.5 text-base font-semibold sm:text-xs"
                    >
                      {ICS_DURATIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} menit
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="ics-alarm-before"
                      className="block text-[11px] font-bold text-[var(--ink-primary)]"
                    >
                      Alarm Kalender
                    </label>
                    <select
                      id="ics-alarm-before"
                      value={icsDraft.alarmBeforeMinutes}
                      onChange={(event) => {
                        setIcsDraft((prev) => ({
                          ...prev,
                          alarmBeforeMinutes: Number(event.target.value) as IcsAlarmBeforeMinutes,
                        }));
                        setIcsDirty(true);
                        if (icsFeedback) setIcsFeedback(null);
                      }}
                      className="stationery-input mt-1 min-h-[44px] w-full px-2.5 text-base font-semibold sm:text-xs"
                    >
                      {ICS_ALARMS.map((m) => {
                        const violatesBuffer = icsDraft.startOffsetMinutes - m < 5;
                        return (
                          <option key={m} value={m} disabled={violatesBuffer}>
                            {m === 0 ? "Saat acara mulai (0 mnt)" : `${m} mnt sebelum`}
                            {violatesBuffer ? " (buffer < 5m)" : ""}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                <p className="font-mono-num rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-3 py-2 text-[11px] font-semibold leading-relaxed text-[var(--ink-secondary)]">
                  {icsSimulationText}
                </p>

                {icsValidationError ? (
                  <p role="alert" className="text-xs font-bold text-[var(--pastel-red-fg)]">
                    {icsValidationError}
                  </p>
                ) : null}

                {icsFeedback ? (
                  <div
                    role={icsFeedback.type === "error" ? "alert" : "status"}
                    className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3 py-2 text-xs font-bold ${
                      icsFeedback.type === "error"
                        ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
                        : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
                    }`}
                  >
                    <span>{icsFeedback.text}</span>
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={savingIcs || Boolean(icsValidationError)}
                  onClick={() => void handleSaveIcsConfig()}
                  className="btn-secondary inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-4 text-xs font-extrabold disabled:opacity-50 sm:w-auto"
                >
                  {savingIcs ? "Menyimpan..." : "Simpan Pengaturan .ics"}
                </button>
              </div>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}
