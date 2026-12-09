"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Check, MessageSquareHeart, Trash2 } from "lucide-react";
import type { CustomMessageConfig, CustomMessageScope, NotificationChannel } from "@/lib/types";

interface CustomMessageCardProps {
  customMessage: CustomMessageConfig | null;
  recipientName: string;
  channel?: NotificationChannel;
  onChanged: () => Promise<void>;
}

const PRESET_MESSAGES = [
  "Semangat jaga hari ini!",
  "Jangan lupa makan & minum air!",
  "Hati-hati di jalan ya!",
] as const;

export function CustomMessageCard({
  customMessage,
  recipientName,
  channel = "email",
  onChanged,
}: CustomMessageCardProps) {
  const [messageText, setMessageText] = useState(customMessage?.message ?? "");
  const [scope, setScope] = useState<CustomMessageScope>(
    customMessage?.scope ?? "today_only",
  );
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isDirty) {
      setMessageText(customMessage?.message ?? "");
      setScope(customMessage?.scope ?? "today_only");
    }
  }, [customMessage?.message, customMessage?.scope, customMessage?.updatedAt, isDirty]);

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/attendance/message", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: messageText.trim(),
          scope,
        }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menyimpan catatan kecil.",
        });
        return;
      }

      setIsDirty(false);
      setFeedback({
        type: "success",
        text: body.message ?? "Catatan udah kesimpan!",
      });
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan catatan.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleClear() {
    setClearing(true);
    setFeedback(null);

    try {
      const response = await fetch("/api/attendance/message", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: "",
          scope: "today_only",
        }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menghapus catatan.",
        });
        return;
      }

      setMessageText("");
      setScope("today_only");
      setIsDirty(false);
      setFeedback({
        type: "success",
        text: body.message ?? "Catatan udah dihapus.",
      });
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menghapus catatan.",
      });
    } finally {
      setClearing(false);
    }
  }

  return (
    <section
      aria-labelledby="custom-message-heading"
      className="stationery-card flex h-full min-w-0 flex-col overflow-hidden p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            id="custom-message-heading"
            className="font-display text-lg font-extrabold text-[#1E293B]"
          >
            Catatan Kecil untuk {recipientName}
          </h2>
          <p className="mt-0.5 text-xs font-medium text-[#64748B]">
            {channel === "whatsapp"
              ? "Bakal nyelip manis di pengingat WhatsApp otomatis."
              : channel === "both"
                ? "Bakal nyelip manis di pengingat Email & WhatsApp."
                : "Bakal nyelip manis di pengingat otomatis."}
          </p>
        </div>

        {customMessage ? (
          <span className="inline-flex items-center gap-1 rounded-full border-2 border-[#1E293B] bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-extrabold text-[#92400E]">
            <MessageSquareHeart className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
            <span>{customMessage.scope === "today_only" ? "Hari ini" : "Aktif terus"}</span>
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Pilihan cepat pesan">
        {PRESET_MESSAGES.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => {
              setMessageText(preset);
              setIsDirty(true);
              if (feedback) setFeedback(null);
            }}
            className="tactile-squish min-h-[40px] rounded-full border-2 border-[#1E293B] bg-[#FEF3C7] px-3.5 py-1.5 text-xs font-bold text-[#92400E] hover:bg-[#FDE68A]"
          >
            {preset}
          </button>
        ))}
      </div>

      <form onSubmit={handleSave} className="mt-3.5 flex flex-1 flex-col justify-between gap-3.5">
        <div className="space-y-3">
          <div>
            <label htmlFor="custom-message-textarea" className="sr-only">
              Isi pesan pribadi
            </label>
            <textarea
              id="custom-message-textarea"
              rows={4}
              maxLength={500}
              value={messageText}
              onChange={(event) => {
                setMessageText(event.target.value);
                setIsDirty(true);
              }}
              placeholder="Tulis pesan penyemangat atau pilih preset di atas..."
              className="stationery-input w-full px-3.5 py-2.5 text-base sm:text-sm"
            />
            <div className="mt-1.5 flex items-center justify-between text-xs font-semibold text-[#64748B]">
              <span>{isDirty ? "Belum disimpan" : "Udah kesimpan"}</span>
              <span className="font-mono-num">{messageText.length}/500</span>
            </div>
          </div>

          <fieldset>
            <legend className="sr-only">Masa berlaku pesan</legend>
            <div className="grid grid-cols-2 gap-2">
              <label
                htmlFor="scope-today-only"
                className={`tactile-squish flex min-h-[44px] items-center justify-center gap-2 rounded-full border-2 border-[#1E293B] px-3 text-xs font-bold ${
                  scope === "today_only"
                    ? "bg-[#DBEAFE] text-[#1D4ED8]"
                    : "bg-[#FAFBFD] text-[#64748B] hover:text-[#1E293B]"
                }`}
              >
                <input
                  id="scope-today-only"
                  type="radio"
                  name="custom-message-scope"
                  value="today_only"
                  checked={scope === "today_only"}
                  onChange={() => {
                    setScope("today_only");
                    setIsDirty(true);
                  }}
                  className="h-4 w-4 accent-[#3B82F6]"
                />
                <span>Hanya hari ini</span>
              </label>

              <label
                htmlFor="scope-always"
                className={`tactile-squish flex min-h-[44px] items-center justify-center gap-2 rounded-full border-2 border-[#1E293B] px-3 text-xs font-bold ${
                  scope === "always"
                    ? "bg-[#DBEAFE] text-[#1D4ED8]"
                    : "bg-[#FAFBFD] text-[#64748B] hover:text-[#1E293B]"
                }`}
              >
                <input
                  id="scope-always"
                  type="radio"
                  name="custom-message-scope"
                  value="always"
                  checked={scope === "always"}
                  onChange={() => {
                    setScope("always");
                    setIsDirty(true);
                  }}
                  className="h-4 w-4 accent-[#3B82F6]"
                />
                <span>Pakai terus</span>
              </label>
            </div>
          </fieldset>

          {feedback ? (
            <div
              role={feedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[#1E293B] px-3.5 py-2.5 text-xs font-bold ${
                feedback.type === "error"
                  ? "bg-[#FEE2E2] text-[#991B1B]"
                  : "bg-[#DCFCE7] text-[#166534]"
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
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="submit"
            disabled={saving || clearing}
            className="btn-hero inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full px-5 text-sm font-extrabold disabled:opacity-60 sm:flex-none"
          >
            {saving ? "Menyimpan..." : "Simpan Catatan"}
          </button>

          {customMessage ? (
            <button
              type="button"
              disabled={saving || clearing}
              onClick={() => void handleClear()}
              className="btn-danger-pill inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-extrabold disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              <span>{clearing ? "Hapus..." : "Hapus"}</span>
            </button>
          ) : null}
        </div>
      </form>
    </section>
  );
}
