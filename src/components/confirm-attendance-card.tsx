"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, Clock, ShieldAlert } from "lucide-react";
import { formatIsoToWibTime } from "@/lib/timezone";
import type { ConfirmedBy } from "@/lib/types";

export type ConfirmInitialState =
  | "ready"
  | "already_confirmed"
  | "invalid_window"
  | "invalid_token"
  | "missing_params"
  | "config_error";

interface ConfirmAttendanceCardProps {
  initialState: ConfirmInitialState;
  dateWib: string;
  dateFormatted: string;
  token: string;
  via?: string;
  initialConfirmedTimeLabel?: string;
  initialConfirmedBy?: ConfirmedBy;
  partnerName?: string;
  errorDetail?: string;
}

export function ConfirmAttendanceCard({
  initialState,
  dateWib,
  dateFormatted,
  token,
  via,
  initialConfirmedTimeLabel,
  initialConfirmedBy,
  partnerName,
  errorDetail,
}: ConfirmAttendanceCardProps) {
  const [status, setStatus] = useState<ConfirmInitialState>(initialState);
  const [justCelebrated, setJustCelebrated] = useState(false);
  const [confirmedTime, setConfirmedTime] = useState<string | undefined>(
    initialConfirmedTimeLabel,
  );
  const [confirmedBy, setConfirmedBy] = useState<ConfirmedBy | undefined>(initialConfirmedBy);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  async function handleConfirm() {
    setSubmitting(true);
    setSubmitError(null);

    try {
      const response = await fetch("/api/attendance/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date: dateWib,
          token,
          ...(via ? { via } : {}),
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        error?: string;
        message?: string;
        data?: {
          record?: {
            confirmedAt: string;
            confirmedBy: ConfirmedBy;
          };
        };
      };

      if (!response.ok || !body.ok) {
        if (body.error === "DATE_OUT_OF_WINDOW") {
          setSubmitError(
            "Link konfirmasi ini udah lewat batas waktunya. Kalau masih perlu dicatat, minta pengirim tandai langsung aja ya.",
          );
        } else if (body.error === "INVALID_TOKEN" || body.error === "VALIDATION_ERROR") {
          setSubmitError(
            "Link konfirmasi ini udah nggak berlaku. Coba buka link dari pesan pengingat terbaru ya.",
          );
        } else {
          setSubmitError(
            "Absenmu belum sempat tersimpan nih. Coba pencet tombolnya lagi sebentar lagi ya.",
          );
        }
        setSubmitting(false);
        return;
      }

      if (body.data?.record?.confirmedAt) {
        setConfirmedTime(formatIsoToWibTime(body.data.record.confirmedAt));
        setConfirmedBy(body.data.record.confirmedBy);
      }

      setJustCelebrated(true);
      setStatus("already_confirmed");
      setSubmitting(false);
    } catch {
      setSubmitError(
        "Koneksimu lagi terputus nih. Cek jaringan internetnya sebentar, lalu pencet tombolnya lagi ya.",
      );
      setSubmitting(false);
    }
  }

  if (status === "already_confirmed") {
    return (
      <section className="stationery-card overflow-hidden">
        <div className="candy-stripe-ribbon" aria-hidden="true" />
        <div className="flex flex-col items-center p-6 text-center sm:p-8">
          <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]">
            <CheckCircle2
              className={`h-9 w-9 ${justCelebrated ? "animate-celebrate-pop" : ""}`}
              strokeWidth={2.2}
              aria-hidden="true"
            />
          </div>

          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] px-3 py-1 text-xs font-extrabold text-[var(--pastel-green-fg)]">
            <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
            <span>Absen Udah Tercatat</span>
          </div>

          <h1 className="font-display mt-3.5 text-2xl font-extrabold text-[var(--ink-primary)] sm:text-3xl">
            {partnerName ? `Oke beres, ${partnerName}!` : "Oke beres, absen udah tercatat!"}
          </h1>
          <p className="font-mono-num mt-1.5 text-sm font-bold text-[var(--ink-secondary)]">{dateFormatted}</p>

          <div className="mt-5 w-full rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-4 text-left text-sm text-[var(--ink-secondary)]">
            {confirmedTime ? (
              <p className="flex items-center gap-2 font-semibold text-[var(--ink-primary)]">
                <Clock className="h-4 w-4 shrink-0 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
                <span>
                  Tercatat jam <strong className="font-mono-num">{confirmedTime}</strong>
                  {confirmedBy === "dashboard_manual"
                    ? " (ditandai manual)"
                    : " (lewat link pengingat)"}
                </span>
              </p>
            ) : null}
            <p className="mt-2 leading-relaxed">
              Absen hari ini udah aman tercatat, jadi nggak bakal ada pengingat lagi sampai besok. Halaman ini boleh langsung ditutup ya.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (status !== "ready") {
    const titleByState: Record<Exclude<ConfirmInitialState, "ready" | "already_confirmed">, string> =
      {
        missing_params: "Link Konfirmasi Kurang Lengkap",
        invalid_window: "Link Udah Nggak Berlaku",
        invalid_token: "Link Konfirmasi Nggak Cocok",
        config_error: "Halaman Lagi Bermasalah",
      };

    const defaultMessageByState: Record<
      Exclude<ConfirmInitialState, "ready" | "already_confirmed">,
      string
    > = {
      missing_params:
        "Link yang kamu buka kayaknya kurang lengkap atau terpotong. Coba buka langsung link dari pesan pengingat terbaru ya.",
      invalid_window:
        "Link konfirmasi ini cuma berlaku buat absen hari ini atau kemarin (WIB). Kalau masih perlu dicatat, minta pengirim tandai langsung aja ya.",
      invalid_token:
        "Link konfirmasi ini udah nggak berlaku. Coba buka link dari pesan pengingat terbaru ya.",
      config_error:
        "Lagi ada gangguan sebentar di halaman ini. Coba muat ulang sebentar lagi, atau kabari pengirimnya ya.",
    };

    return (
      <section className="stationery-card overflow-hidden">
        <div className="candy-stripe-ribbon" aria-hidden="true" />
        <div className="p-6 sm:p-8">
          <div className="inline-flex items-center gap-2 rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] px-3 py-1 text-xs font-extrabold text-[var(--pastel-red-fg)]">
            <ShieldAlert className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            <span>Belum Bisa Diproses</span>
          </div>

          <h1 className="font-display mt-4 text-2xl font-extrabold text-[var(--ink-primary)]">
            {titleByState[status]}
          </h1>
          {dateFormatted ? (
            <p className="font-mono-num mt-1 text-sm font-semibold text-[var(--ink-secondary)]">
              {dateFormatted}
            </p>
          ) : null}
          <p className="mt-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
            {errorDetail ?? defaultMessageByState[status]}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="stationery-card overflow-hidden">
      <div className="candy-stripe-ribbon" aria-hidden="true" />
      <div className="p-6 sm:p-8">
        <span className="font-mono-num inline-flex items-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] px-3 py-1 text-xs font-extrabold text-[var(--hero-dark)]">
          Konfirmasi Absen · WIB
        </span>

        <h1 className="font-display mt-3.5 text-2xl font-extrabold leading-snug text-[var(--ink-primary)] sm:text-3xl">
          {partnerName ? `Hai ${partnerName}, udah absen?` : "Udah absen hari ini?"}
        </h1>

        <p className="font-mono-num mt-1.5 text-sm font-bold text-[var(--ink-secondary)]">
          {dateFormatted}
        </p>

        <p className="mt-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
          Kalau udah beres absen, tinggal tekan tombol di bawah ya biar hari ini nggak dikirim pengingat lagi.
        </p>

        {submitError ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] p-3.5 text-sm font-semibold text-[var(--pastel-red-fg)]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>{submitError}</span>
          </div>
        ) : null}

        <button
          type="button"
          onClick={handleConfirm}
          disabled={submitting}
          className="btn-hero mt-6 inline-flex min-h-[54px] w-full items-center justify-center gap-2.5 rounded-full px-6 text-base font-extrabold disabled:opacity-60"
        >
          <CheckCircle2 className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          <span>{submitting ? "Lagi nyimpan absen..." : "Aku Udah Absen"}</span>
        </button>

        <p className="mt-4 text-center text-xs font-medium leading-relaxed text-[var(--ink-secondary)]">
          Absenmu baru tercatat setelah tombol di atas ditekan ya.
        </p>
      </div>
    </section>
  );
}
