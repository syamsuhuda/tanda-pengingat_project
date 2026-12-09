"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Mail, MessageCircle, Send, X } from "lucide-react";
import type { AttendanceIcsConfig, NotificationChannel } from "@/lib/types";

interface ManualTriggerModalProps {
  open: boolean;
  todayWib: string;
  recipientName: string;
  recipientEmail: string;
  recipientWhatsapp?: string;
  recipientChannel?: NotificationChannel;
  waGatewayOk?: boolean | null;
  waGatewayLabel?: string;
  defaultSenderName: string;
  isAlreadyConfirmed: boolean;
  activeCustomMessage: string | null;
  icsConfig: AttendanceIcsConfig;
  onClose: () => void;
  onSent: () => Promise<void>;
}

export function ManualTriggerModal({
  open,
  todayWib,
  recipientName,
  recipientEmail,
  recipientWhatsapp,
  recipientChannel = "email",
  waGatewayOk = null,
  waGatewayLabel,
  defaultSenderName,
  isAlreadyConfirmed,
  activeCustomMessage,
  icsConfig,
  onClose,
  onSent,
}: ManualTriggerModalProps) {
  const [note, setNote] = useState(activeCustomMessage ?? "");
  const [noteTouched, setNoteTouched] = useState(false);
  const [overrideSenderOpen, setOverrideSenderOpen] = useState(false);
  const [senderOverride, setSenderOverride] = useState(defaultSenderName);
  const [senderTouched, setSenderTouched] = useState(false);
  const [includeIcs, setIncludeIcs] = useState(icsConfig.manualIncludeIcs);
  const [channel, setChannel] = useState<NotificationChannel>(recipientChannel);
  const [forceSend, setForceSend] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setFeedback(null);
      setForceSend(false);
      setOverrideSenderOpen(false);
      setSenderOverride(defaultSenderName);
      setSenderTouched(false);
      setIncludeIcs(icsConfig.manualIncludeIcs);
      setChannel(recipientChannel);
      setNote(activeCustomMessage ?? "");
      setNoteTouched(false);
    }
    wasOpenRef.current = open;
  }, [open, activeCustomMessage, defaultSenderName, icsConfig.manualIncludeIcs, recipientChannel]);

  useEffect(() => {
    if (open && !noteTouched) {
      setNote(activeCustomMessage ?? "");
    }
  }, [open, activeCustomMessage, noteTouched]);

  useEffect(() => {
    if (open && !senderTouched) {
      setSenderOverride(defaultSenderName);
    }
  }, [open, defaultSenderName, senderTouched]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !submitting) {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, submitting]);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isAlreadyConfirmed && !forceSend) {
      setFeedback({
        type: "error",
        text: "Hari ini udah tercatat absen. Centang konfirmasi kirim ulang kalau tetap mau kirim ya.",
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/attendance/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customNote: note.trim() || undefined,
          senderName:
            overrideSenderOpen && senderOverride.trim()
              ? senderOverride.trim()
              : undefined,
          useActiveMessage: false,
          includeIcs,
          channel,
          forceSend: isAlreadyConfirmed ? forceSend : false,
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
      };

      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal mengirim pengingat manual.",
        });
        return;
      }

      setFeedback({
        type: "success",
        text: body.message ?? `Pengingat udah terkirim ke ${recipientName}!`,
      });
      await onSent();
      setTimeout(() => {
        onClose();
      }, 650);
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat mengirim pengingat.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-trigger-title"
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border-2 border-[#1E293B] bg-white sm:rounded-[24px]"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[#1E293B] bg-white px-5 py-4">
          <div>
            <h2
              id="manual-trigger-title"
              className="font-display text-lg font-extrabold text-[#1E293B]"
            >
              Kirim Pengingat ke {recipientName}
            </h2>
            <p className="font-mono-num mt-0.5 text-xs font-semibold text-[#64748B]">
              {recipientEmail} · {todayWib}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Tutup modal kirim pengingat"
            className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[#1E293B] bg-[#FAFBFD] text-[#1E293B] hover:bg-[#EFF6FF] disabled:opacity-50"
          >
            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="custom-scrollbar flex-1 space-y-4 overflow-y-auto overscroll-contain p-5"
          style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="modal-manual-note"
                className="text-xs font-extrabold text-[#1E293B]"
              >
                Catatan pribadi (opsional)
              </label>
              {note ? (
                <button
                  type="button"
                  onClick={() => {
                    setNote("");
                    setNoteTouched(true);
                  }}
                  className="text-xs font-bold text-[#1D4ED8] hover:underline"
                >
                  Kosongkan
                </button>
              ) : null}
            </div>
            <textarea
              id="modal-manual-note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                setNoteTouched(true);
              }}
              placeholder="Contoh: Jangan lupa absen sebelum rapat jam 10 ya."
              className="stationery-input mt-1.5 w-full px-3.5 py-2.5 text-base sm:text-sm"
            />
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-extrabold text-[#1E293B]">
              Pilih Kanal Pengiriman
            </span>
            <div role="radiogroup" aria-label="Pilih kanal pengiriman" className="space-y-2">
              {(
                [
                  {
                    value: "email" as const,
                    title: "Email saja",
                    subtitle: recipientEmail,
                    icon: Mail,
                    disabled: false,
                  },
                  {
                    value: "whatsapp" as const,
                    title: "WhatsApp saja",
                    subtitle: recipientWhatsapp || "Nomor WA belum diisi di Pengaturan Bot",
                    icon: MessageCircle,
                    disabled: !recipientWhatsapp,
                    showWaBadge: true,
                  },
                  {
                    value: "both" as const,
                    title: "Email & WhatsApp (Keduanya)",
                    subtitle: recipientWhatsapp
                      ? `${recipientEmail} + ${recipientWhatsapp}`
                      : `${recipientEmail} · Nomor WA belum diisi`,
                    icon: Send,
                    disabled: !recipientWhatsapp,
                    showWaBadge: true,
                  },
                ]
              ).map((opt) => {
                const Icon = opt.icon;
                const isSelected = channel === opt.value;
                const isDefault = recipientChannel === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={opt.disabled}
                    onClick={() => setChannel(opt.value)}
                    className={`tactile-squish flex w-full items-start gap-3 rounded-2xl border-2 border-[#1E293B] px-3.5 py-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${
                      isSelected
                        ? "bg-[#DBEAFE]"
                        : "bg-[#FAFBFD] hover:bg-[#EFF6FF]"
                    }`}
                  >
                    <Icon
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        isSelected ? "text-[#1D4ED8]" : "text-[#64748B]"
                      }`}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-extrabold text-[#1E293B]">{opt.title}</span>
                        {isDefault ? (
                          <span className="rounded-full border border-[#1E293B] bg-white px-2 py-0.5 text-[10px] font-bold text-[#1E293B]">
                            Default
                          </span>
                        ) : null}
                        {opt.showWaBadge && waGatewayOk !== null ? (
                          <span
                            className={`rounded-full border border-[#1E293B] px-2 py-0.5 text-[10px] font-extrabold ${
                              waGatewayOk
                                ? "bg-[#DCFCE7] text-[#166534]"
                                : "bg-[#FEF3C7] text-[#92400E]"
                            }`}
                          >
                            {waGatewayOk ? "Terhubung" : waGatewayLabel ?? "Terputus"}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] font-medium text-[#64748B]">
                        {opt.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            {!recipientWhatsapp ? (
              <p className="text-xs font-semibold text-[#92400E]">
                Isi nomor WhatsApp di Pengaturan Bot &gt; Identitas biar bisa kirim lewat WA.
              </p>
            ) : waGatewayOk === false ? (
              <p className="text-xs font-semibold text-[#92400E]">
                Perhatian: WA Gateway lagi terputus, pengiriman WhatsApp berisiko gagal.
              </p>
            ) : null}
          </div>

          {channel !== "whatsapp" ? (
            <label
              htmlFor="modal-include-ics"
              className="flex min-h-[44px] items-start gap-3 rounded-2xl border-2 border-[#1E293B] bg-[#FAFBFD] px-3.5 py-3 text-sm font-semibold text-[#1E293B]"
            >
              <input
                id="modal-include-ics"
                type="checkbox"
                checked={includeIcs}
                onChange={(event) => setIncludeIcs(event.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#3B82F6]"
              />
              <div>
                <span className="text-xs font-extrabold">Sertakan undangan kalender (.ics)</span>
                <span className="font-mono-num mt-0.5 block text-[11px] font-medium text-[#64748B]">
                  Mulai +{icsConfig.startOffsetMinutes}m · Durasi {icsConfig.durationMinutes}m · Alarm{" "}
                  {icsConfig.alarmBeforeMinutes === 0
                    ? "saat mulai"
                    : `${icsConfig.alarmBeforeMinutes}m sebelum`}
                </span>
              </div>
            </label>
          ) : null}

          <div>
            <button
              type="button"
              onClick={() => setOverrideSenderOpen((prev) => !prev)}
              className="text-xs font-bold text-[#1D4ED8] hover:underline"
            >
              {overrideSenderOpen
                ? "Tutup ubah nama pengirim"
                : `Ubah nama pengirim untuk kiriman ini (default: ${defaultSenderName})`}
            </button>

            {overrideSenderOpen ? (
              <div className="mt-2">
                <label htmlFor="modal-sender-override" className="sr-only">
                  Nama pengirim khusus kiriman ini
                </label>
                <input
                  id="modal-sender-override"
                  type="text"
                  maxLength={60}
                  value={senderOverride}
                  onChange={(event) => {
                    setSenderOverride(event.target.value);
                    setSenderTouched(true);
                  }}
                  placeholder="Ketik nama pengirim khusus..."
                  className="stationery-input min-h-[44px] w-full px-3.5 text-base sm:text-sm"
                />
              </div>
            ) : null}
          </div>

          {isAlreadyConfirmed ? (
            <label
              htmlFor="modal-force-send"
              className="flex min-h-[44px] items-start gap-3 rounded-2xl border-2 border-[#1E293B] bg-[#FEF3C7] px-3.5 py-3 text-xs font-bold leading-relaxed text-[#92400E]"
            >
              <input
                id="modal-force-send"
                type="checkbox"
                checked={forceSend}
                onChange={(event) => setForceSend(event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B82F6]"
              />
              <span>
                Hari ini udah tercatat absen. Tetap kirim pengingat ulang sekarang.
              </span>
            </label>
          ) : null}

          {feedback ? (
            <div
              role={feedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[#1E293B] px-3.5 py-2.5 text-sm font-bold ${
                feedback.type === "error"
                  ? "bg-[#FEE2E2] text-[#991B1B]"
                  : "bg-[#DCFCE7] text-[#166534]"
              }`}
            >
              {feedback.type === "error" ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              ) : (
                <Mail className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              )}
              <span>{feedback.text}</span>
            </div>
          ) : null}

          <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="btn-secondary min-h-[44px] rounded-full px-5 text-sm font-bold disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn-hero inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                  <span>Mengirim...</span>
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  <span>Kirim Sekarang</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
