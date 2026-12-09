import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { LoginForm } from "@/components/login-form";
import { ThemeToggle } from "@/components/theme-toggle";
import { getServerSession } from "@/lib/security";
import { formatWibDateIndonesian, getTodayWibDate } from "@/lib/timezone";

export const metadata: Metadata = {
  title: "Masuk | Pengingat Jadwal",
};

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getServerSession();
  if (session.authenticated) {
    redirect("/");
  }

  const todayFormatted = formatWibDateIndonesian(getTodayWibDate());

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

      <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center px-4 py-8">
        <section className="stationery-card overflow-hidden">
          <div className="candy-stripe-ribbon" aria-hidden="true" />
          <div className="p-6 sm:p-7">
            <span className="font-mono-num inline-flex items-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3 py-1 text-xs font-bold text-[var(--hero-dark)]">
              {todayFormatted}
            </span>
            <h1 className="font-display mt-3.5 text-2xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-[28px]">
              Yuk Masuk ke Panel
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-secondary)]">
              Masukkan PIN kamu buat pantau absen harian, atur hari libur, dan bikin undangan itinerary.
            </p>

            <LoginForm />
          </div>
        </section>
      </main>

      <footer className="mx-auto w-full max-w-[540px] px-4 py-5 text-center text-xs font-medium text-[var(--ink-secondary)]">
        Semua jam di sini mengikuti waktu WIB (Asia/Jakarta).
      </footer>
    </div>
  );
}
