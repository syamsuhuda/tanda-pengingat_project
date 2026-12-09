import type { Metadata } from "next";
import { CalendarClock } from "lucide-react";
import {
  ConfirmAttendanceCard,
  type ConfirmInitialState,
} from "@/components/confirm-attendance-card";
import { ThemeToggle } from "@/components/theme-toggle";
import { verifyAttendanceToken } from "@/lib/security";
import { getActiveRecipient, getAttendanceStatus } from "@/lib/store";
import {
  formatIsoToWibTime,
  formatWibDateIndonesian,
  isValidYmdDate,
  isWithinAttendanceConfirmWindow,
} from "@/lib/timezone";
import type { ConfirmedBy } from "@/lib/types";

export const metadata: Metadata = {
  title: "Konfirmasi Absen | Pengingat Jadwal",
};

export const dynamic = "force-dynamic";

interface ConfirmPageProps {
  searchParams: Promise<{ date?: string; token?: string; via?: string }>;
}

// Permintaan GET ini hanya membaca status (read-only) dan tidak pernah memodifikasi Redis.
export default async function ConfirmPage({ searchParams }: ConfirmPageProps) {
  const params = await searchParams;
  const dateParam = typeof params.date === "string" ? params.date.trim() : "";
  const tokenParam = typeof params.token === "string" ? params.token.trim() : "";
  const viaParam = typeof params.via === "string" ? params.via.trim() : undefined;

  let initialState: ConfirmInitialState = "ready";
  let dateFormatted = "";
  let initialConfirmedTimeLabel: string | undefined;
  let initialConfirmedBy: ConfirmedBy | undefined;
  let partnerName: string | undefined;
  let errorDetail: string | undefined;

  if (!dateParam || !tokenParam) {
    initialState = "missing_params";
  } else if (!isValidYmdDate(dateParam)) {
    initialState = "invalid_window";
    errorDetail =
      "Link konfirmasi ini nggak bisa dibuka. Coba buka link dari pesan pengingat terbaru ya.";
  } else {
    dateFormatted = formatWibDateIndonesian(dateParam);

    if (!isWithinAttendanceConfirmWindow(dateParam)) {
      initialState = "invalid_window";
    } else {
      try {
        if (!verifyAttendanceToken(dateParam, tokenParam)) {
          initialState = "invalid_token";
        } else {
          const [recipient, existing] = await Promise.all([
            getActiveRecipient(),
            getAttendanceStatus(dateParam),
          ]);
          partnerName = recipient.name;
          if (existing) {
            initialState = "already_confirmed";
            initialConfirmedTimeLabel = formatIsoToWibTime(existing.confirmedAt);
            initialConfirmedBy = existing.confirmedBy;
          } else {
            initialState = "ready";
          }
        }
      } catch {
        initialState = "config_error";
        errorDetail =
          "Lagi ada gangguan sebentar waktu ngecek status absenmu. Coba muat ulang halamannya bentar lagi ya.";
      }
    }
  }

  return (
    <div className="flex min-h-dvh flex-col text-[var(--ink-primary)]">
      <header className="border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)]">
        <div className="mx-auto flex w-full max-w-[540px] items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5 text-[var(--ink-primary)]">
            <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
              <CalendarClock className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </div>
            <span className="font-display text-lg font-extrabold tracking-tight">
              Pengingat Jadwal
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono-num rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3 py-1 text-xs font-bold text-[var(--hero-dark)]">
              WIB
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[500px] flex-1 flex-col justify-center px-4 py-8">
        <ConfirmAttendanceCard
          initialState={initialState}
          dateWib={dateParam}
          dateFormatted={dateFormatted}
          token={tokenParam}
          via={viaParam}
          initialConfirmedTimeLabel={initialConfirmedTimeLabel}
          initialConfirmedBy={initialConfirmedBy}
          partnerName={partnerName}
          errorDetail={errorDetail}
        />
      </main>

      <footer className="mx-auto w-full max-w-[540px] px-4 py-5 text-center text-xs font-medium text-[var(--ink-secondary)]">
        Pengingat Absen Harian · Waktu WIB
      </footer>
    </div>
  );
}
