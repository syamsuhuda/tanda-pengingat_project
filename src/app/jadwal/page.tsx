import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { CalendarDays, LockKeyhole } from "lucide-react";
import { JadwalClientShell } from "@/components/schedule/JadwalClientShell";
import { getScheduleMonth, getScheduleProfile } from "@/lib/schedule-store";
import { getScheduleRevisionMeta } from "@/lib/scheduleSync";
import { hasScheduleAccess } from "@/lib/security";
import { getPartnerBotEnabled } from "@/lib/store";
import { getTodayWibDate } from "@/lib/timezone";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Jadwal Dinas",
  description: "Lihat, periksa, dan simpan jadwal dinas bulanan.",
  appleWebApp: {
    capable: true,
    title: "Jadwal Dinas",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  themeColor: "#FAFBFD",
};

interface JadwalPageProps {
  searchParams: Promise<{ token?: string; invalid?: string }>;
}

export default async function JadwalPage({ searchParams }: JadwalPageProps) {
  const params = await searchParams;
  const tokenParam = typeof params.token === "string" ? params.token.trim() : "";

  if (tokenParam) {
    redirect(`/api/schedule/auth?token=${encodeURIComponent(tokenParam)}`);
  }

  const allowed = await hasScheduleAccess();
  if (!allowed) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-10 text-[var(--ink-primary)]">
        <div className="stationery-card w-full max-w-md overflow-hidden text-center">
          <div className="candy-stripe-ribbon" aria-hidden="true" />
          <div className="p-6 sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
              {params.invalid ? (
                <LockKeyhole className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              ) : (
                <CalendarDays className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              )}
            </div>
            <h1 className="font-display mt-4 text-xl font-extrabold text-[var(--ink-primary)]">
              Jadwal Dinas
            </h1>
            <p className="mt-2 text-sm font-medium leading-relaxed text-[var(--ink-secondary)]">
              {params.invalid
                ? "Tautan jadwal ini udah nggak berlaku. Minta tautan terbaru yang dibagikan ke kamu ya."
                : "Halaman ini khusus dibuka lewat tautan jadwal yang dibagikan ke kamu."}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const currentMonth = getTodayWibDate().slice(0, 7);
  const [{ record, exists }, profile, partnerBotEnabled, revisionMeta] = await Promise.all([
    getScheduleMonth(currentMonth),
    getScheduleProfile(),
    getPartnerBotEnabled(),
    getScheduleRevisionMeta(currentMonth),
  ]);

  return (
    <JadwalClientShell
      initialMonth={currentMonth}
      initialExists={exists}
      initialRecord={record}
      initialRevision={revisionMeta.revision}
      initialProfile={profile}
      initialPartnerBotEnabled={partnerBotEnabled}
    />
  );
}
