import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { CalendarDays, LockKeyhole } from "lucide-react";
import { JadwalClientShell } from "@/components/schedule/JadwalClientShell";
import { getScheduleMonth, getScheduleProfile } from "@/lib/schedule-store";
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
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  themeColor: "#051336",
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
      <div className="flex min-h-dvh flex-col items-center justify-center bg-[#051336] px-4 py-10 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-white/15 bg-white/[0.05] p-6 text-center shadow-2xl sm:p-8">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-300/30 bg-sky-400/15 text-sky-300">
            {params.invalid ? (
              <LockKeyhole className="h-6 w-6" />
            ) : (
              <CalendarDays className="h-6 w-6" />
            )}
          </div>
          <h1 className="font-display mt-4 text-xl font-bold text-white">Jadwal Dinas</h1>
          <p className="mt-2 text-sm leading-relaxed text-blue-100/85">
            {params.invalid
              ? "Tautan jadwal ini sudah tidak berlaku. Minta tautan terbaru yang dibagikan ke kamu ya."
              : "Halaman ini khusus dibuka lewat tautan jadwal yang dibagikan."}
          </p>
        </div>
      </div>
    );
  }

  const currentMonth = getTodayWibDate().slice(0, 7);
  const [{ record, exists }, profile, partnerBotEnabled] = await Promise.all([
    getScheduleMonth(currentMonth),
    getScheduleProfile(),
    getPartnerBotEnabled(),
  ]);

  return (
    <JadwalClientShell
      initialMonth={currentMonth}
      initialExists={exists}
      initialRecord={record}
      initialProfile={profile}
      initialPartnerBotEnabled={partnerBotEnabled}
    />
  );
}
