"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BellRing,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  KeyRound,
  LogOut,
  RefreshCw,
  X,
} from "lucide-react";
import { AttendanceTab } from "@/components/dashboard/attendance-tab";
import { ItineraryTab } from "@/components/dashboard/itinerary-tab";
import { JadwalDinasTab } from "@/components/dashboard/jadwal-dinas-tab";
import { SecurityPinModal } from "@/components/dashboard/security-pin-modal";
import { ThemeToggle } from "@/components/theme-toggle";
import {
  useLiveDashboardStatus,
  type ExternalDashboardEvent,
  type LiveConnectionState,
} from "@/hooks/useLiveDashboardStatus";
import { formatWibDateShortIndonesian } from "@/lib/timezone";
import type { ActiveRecipientConfig, FriendContact } from "@/lib/types";

type ActiveTab = "attendance" | "schedule" | "itinerary";

interface LiveToastItem {
  id: string;
  text: string;
}

function formatRelativeSync(lastSyncedAt: number | null, nowMs: number): string {
  if (!lastSyncedAt) return "Menyambungkan...";
  const diffSec = Math.max(0, Math.floor((nowMs - lastSyncedAt) / 1000));
  if (diffSec < 5) return "Baru saja";
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  return `${diffMin} mnt lalu`;
}

const CONNECTION_META: Record<
  LiveConnectionState,
  { label: string; dotClass: string; badgeClass: string }
> = {
  live: {
    label: "Live",
    dotClass: "bg-[var(--pastel-green-fg)] animate-status-dot",
    badgeClass: "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]",
  },
  reconnecting: {
    label: "Menyambung...",
    dotClass: "bg-[var(--pastel-amber-fg)]",
    badgeClass: "border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
  },
  offline: {
    label: "Offline",
    dotClass: "bg-[var(--pastel-red-fg)]",
    badgeClass: "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]",
  },
};

export function DashboardShell() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ActiveTab>("attendance");
  const [contacts, setContacts] = useState<FriendContact[]>([]);
  const [contactGroups, setContactGroups] = useState<string[]>([]);
  const [loggingOut, setLoggingOut] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [toasts, setToasts] = useState<LiveToastItem[]>([]);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (text: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [{ id, text }, ...prev].slice(0, 3));
      const timer = setTimeout(() => {
        dismissToast(id);
      }, 6000);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const handleUnauthorized = useCallback(() => {
    router.replace("/login");
  }, [router]);

  const handleExternalEvent = useCallback(
    (event: ExternalDashboardEvent) => {
      if (event.kind === "attendance_confirmed") {
        pushToast(`${event.partnerName} baru saja konfirmasi absen hari ini!`);
      } else if (event.kind === "stage_sent") {
        pushToast(`${event.label} (${event.scheduledTimeWib}) baru saja terkirim.`);
      } else if (event.kind === "date_rollover") {
        pushToast(`Hari berganti ke ${event.newDateFormatted}. Status hari baru sudah dimuat.`);
      }
    },
    [pushToast],
  );

  const {
    data: statusData,
    isInitialLoading,
    isSyncing,
    error: statusError,
    connectionState,
    lastSyncedAt,
    triggerRefresh,
    updateRecipientLocally,
  } = useLiveDashboardStatus({
    onUnauthorized: handleUnauthorized,
    onExternalEvent: handleExternalEvent,
  });

  useEffect(() => {
    setNowTickMs(Date.now());
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        setNowTickMs(Date.now());
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [lastSyncedAt]);

  const loadContacts = useCallback(async () => {
    try {
      const response = await fetch("/api/contacts", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      const body = (await response.json()) as {
        ok: boolean;
        data?: { contacts: FriendContact[]; groups: string[] };
      };
      if (response.ok && body.ok && body.data) {
        setContacts(body.data.contacts);
        setContactGroups(body.data.groups);
      }
    } catch {
      // Penanganan error kontak ditampilkan di tab itinerary atau modal kontak.
    }
  }, [router]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  const handleRecipientUpdated = useCallback(
    async (nextRecipient: ActiveRecipientConfig) => {
      updateRecipientLocally(nextRecipient);
      await triggerRefresh(true, true);
    },
    [triggerRefresh, updateRecipientLocally],
  );

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      router.replace("/login");
      router.refresh();
    }
  }

  const connMeta = CONNECTION_META[connectionState];
  const syncLabel = formatRelativeSync(lastSyncedAt, nowTickMs);

  return (
    <div className="min-h-dvh text-[var(--ink-primary)]">
      {/* Sticky Top Stationery Header */}
      <header
        className="sticky top-0 z-30 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)]"
        style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
      >
        <div className="mx-auto flex max-w-[1140px] items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:flex-initial sm:gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)] sm:h-10 sm:w-10">
              <CalendarClock
                className="animate-bell-tilt h-5 w-5"
                strokeWidth={2}
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="font-display truncate text-sm font-extrabold leading-tight text-[var(--ink-primary)] sm:text-lg">
                  Pengingat Jadwal
                </span>
                <span
                  aria-live="polite"
                  className={`hidden shrink-0 items-center gap-1.5 rounded-full border-2 px-2 py-0.5 text-[11px] font-bold sm:inline-flex ${connMeta.badgeClass}`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 rounded-full ${connMeta.dotClass}`}
                  />
                  <span>{connMeta.label}</span>
                </span>
              </div>
              <p className="font-mono-num truncate text-[11px] font-medium text-[var(--ink-secondary)] sm:text-xs">
                {statusData ? (
                  <>
                    <span className="sm:hidden">
                      {`${formatWibDateShortIndonesian(statusData.todayWib).replace(/\s+\d{4}$/, "")} · ${statusData.nowWibTime}`}
                    </span>
                    <span className="hidden sm:inline">
                      {`${statusData.todayFormatted} · ${statusData.nowWibTime}`}
                    </span>
                  </>
                ) : (
                  "Waktu WIB"
                )}
                <span className="hidden lg:inline"> · Sinkron {syncLabel}</span>
              </p>
            </div>
          </div>

          {/* Navigasi Tab Desktop (cepat dijangkau di top bar tanpa mengganggu konten bawah) */}
          <nav
            aria-label="Navigasi utama desktop"
            role="tablist"
            className="hidden items-center gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1 md:flex"
          >
            <button
              type="button"
              role="tab"
              id="tab-attendance-desktop"
              aria-selected={activeTab === "attendance"}
              aria-controls="panel-attendance"
              onClick={() => {
                setActiveTab("attendance");
                void triggerRefresh(true, true);
              }}
              className={`tactile-squish inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 text-xs font-extrabold ${
                activeTab === "attendance"
                  ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <BellRing className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Absen</span>
            </button>

            <button
              type="button"
              role="tab"
              id="tab-schedule-desktop"
              aria-selected={activeTab === "schedule"}
              aria-controls="panel-schedule"
              onClick={() => setActiveTab("schedule")}
              className={`tactile-squish inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 text-xs font-extrabold ${
                activeTab === "schedule"
                  ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <CalendarDays className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Dinas</span>
            </button>

            <button
              type="button"
              role="tab"
              id="tab-itinerary-desktop"
              aria-selected={activeTab === "itinerary"}
              aria-controls="panel-itinerary"
              onClick={() => setActiveTab("itinerary")}
              className={`tactile-squish inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 text-xs font-extrabold ${
                activeTab === "itinerary"
                  ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <CalendarPlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span>Itinerary</span>
            </button>
          </nav>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <ThemeToggle />

            <button
              type="button"
              onClick={() => void Promise.all([triggerRefresh(true, true), loadContacts()])}
              disabled={isSyncing || isInitialLoading}
              aria-label="Muat ulang data dashboard"
              title={`Sinkron: ${syncLabel}`}
              className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${isSyncing ? "animate-spin text-[var(--hero)]" : ""}`}
                strokeWidth={2}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => setSecurityModalOpen(true)}
              aria-label="Keamanan dan Ubah PIN"
              title="Keamanan & Ubah PIN"
              className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
            >
              <KeyRound className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              aria-label="Keluar dari dashboard"
              title="Keluar"
              className="btn-danger-pill inline-flex h-11 w-11 items-center justify-center gap-1.5 rounded-full text-xs font-bold disabled:opacity-50 lg:w-auto lg:px-3.5"
            >
              <LogOut className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span className="hidden lg:inline">{loggingOut ? "Keluar..." : "Keluar"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Live Toasts */}
      {toasts.length > 0 ? (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 z-50 mx-auto flex w-[calc(100vw-2rem)] max-w-md flex-col gap-2 sm:inset-x-auto sm:right-6 sm:left-auto sm:w-auto"
          style={{ top: "calc(4.5rem + env(safe-area-inset-top, 0px))" }}
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-4 py-3 text-sm font-semibold text-[var(--ink-primary)]"
            >
              <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <span className="flex-1 pt-0.5">{toast.text}</span>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                aria-label="Tutup notifikasi"
                className="tactile-squish -mt-1 -mr-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 border-transparent text-[var(--ink-secondary)] hover:border-[var(--border-ink)] hover:bg-[var(--hero-tint)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {/* Main Content Container */}
      <main className="pb-bottom-nav mx-auto w-full max-w-[1140px] overflow-x-hidden px-4 pt-4 sm:px-6 sm:pt-5">
        {isInitialLoading && !statusData ? (
          <section
            aria-busy="true"
            className="stationery-card p-10 text-center"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
              <RefreshCw
                className="h-5 w-5 animate-spin"
                strokeWidth={2}
                aria-hidden="true"
              />
            </div>
            <p className="mt-3.5 text-sm font-bold text-[var(--ink-primary)]">
              Lagi nyiapin status hari ini (WIB)...
            </p>
            <p className="mt-1 text-xs text-[var(--ink-secondary)]">
              Sebentar ya, lagi nyambungin ke catatan terbaru.
            </p>
          </section>
        ) : statusError && !statusData ? (
          <section
            role="alert"
            className="stationery-card p-6 sm:p-8"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]">
                <AlertCircle className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </div>
              <div>
                <h1 className="font-display text-xl font-extrabold text-[var(--ink-primary)]">
                  Dashboard Belum Bisa Dimuat
                </h1>
                <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">{statusError}</p>
                <button
                  type="button"
                  onClick={() => void triggerRefresh(true, true)}
                  className="btn-hero mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-full px-5 text-sm font-bold"
                >
                  <RefreshCw className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  <span>Coba Muat Ulang</span>
                </button>
              </div>
            </div>
          </section>
        ) : statusData ? (
          <>
            <div className="mb-3 flex items-center justify-between gap-2 text-xs font-medium text-[var(--ink-secondary)] sm:hidden">
              <span
                aria-live="polite"
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border-2 px-2 py-0.5 text-[11px] font-bold ${connMeta.badgeClass}`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${connMeta.dotClass}`}
                />
                <span>{connMeta.label}</span>
              </span>
              <span className="font-mono-num font-semibold text-[var(--ink-primary)]">
                Sinkron {syncLabel}
              </span>
            </div>

            {statusError ? (
              <div
                role="alert"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-4 py-3 text-xs font-semibold text-[var(--pastel-amber-fg)]"
              >
                <span>{statusError}</span>
                <button
                  type="button"
                  onClick={() => void triggerRefresh(true, true)}
                  className="btn-secondary min-h-[40px] shrink-0 rounded-full px-3.5 text-xs font-bold"
                >
                  Coba Lagi
                </button>
              </div>
            ) : null}

            <div
              id="panel-attendance"
              role="tabpanel"
              aria-labelledby="tab-attendance"
              hidden={activeTab !== "attendance"}
            >
              {activeTab === "attendance" ? (
                <AttendanceTab
                  data={statusData}
                  connectionState={connectionState}
                  onRefresh={() => triggerRefresh(true, true)}
                  onRecipientUpdated={handleRecipientUpdated}
                  onOpenSecurityModal={() => setSecurityModalOpen(true)}
                />
              ) : null}
            </div>

            <div
              id="panel-schedule"
              role="tabpanel"
              aria-labelledby="tab-schedule"
              hidden={activeTab !== "schedule"}
            >
              {activeTab === "schedule" ? (
                <JadwalDinasTab
                  todayWib={statusData.todayWib}
                  onScheduleChanged={() => void triggerRefresh(true, true)}
                />
              ) : null}
            </div>

            <div
              id="panel-itinerary"
              role="tabpanel"
              aria-labelledby="tab-itinerary"
              hidden={activeTab !== "itinerary"}
            >
              <ItineraryTab
                todayWib={statusData.todayWib}
                partnerName={statusData.recipient.name}
                partnerEmail={statusData.recipient.email}
                partnerWhatsapp={statusData.recipient.whatsapp}
                defaultSenderName={statusData.senderName}
                contacts={contacts}
                contactGroups={contactGroups}
                onContactsChanged={loadContacts}
                onSentSuccess={() => triggerRefresh(true, true)}
              />
            </div>
          </>
        ) : null}
      </main>

      {/* Signature laras-app Fixed Bottom Navigation Bar (Mobile) with Elevated Center Circle */}
      <nav
        aria-label="Navigasi utama ponsel"
        role="tablist"
        className="fixed inset-x-0 bottom-0 z-40 border-t-2 border-[var(--border-ink)] bg-[var(--surface-white)] md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto grid max-w-[540px] grid-cols-3 items-end gap-2 px-4 pt-1.5 pb-2">
          <button
            type="button"
            role="tab"
            id="tab-attendance"
            aria-selected={activeTab === "attendance"}
            aria-controls="panel-attendance"
            onClick={() => {
              setActiveTab("attendance");
              void triggerRefresh(true, true);
            }}
            className={`tactile-squish flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full border-2 px-3 py-1.5 text-xs font-bold ${
              activeTab === "attendance"
                ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                : "border-transparent bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--hero-tint)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <BellRing className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            <span>Absen</span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-schedule"
            aria-selected={activeTab === "schedule"}
            aria-controls="panel-schedule"
            onClick={() => setActiveTab("schedule")}
            className="tactile-squish group flex flex-col items-center justify-end pb-0.5"
          >
            <span
              className={`-mt-7 flex h-14 w-14 items-center justify-center rounded-full border-2 border-[var(--border-ink)] transition-colors ${
                activeTab === "schedule"
                  ? "bg-[var(--hero)] text-white"
                  : "bg-[var(--hero-tint)] text-[var(--ink-primary)] group-hover:bg-[var(--hero-soft)]"
              }`}
            >
              <CalendarDays className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
            </span>
            <span
              className={`mt-1 text-xs font-bold ${
                activeTab === "schedule" ? "text-[var(--hero-dark)]" : "text-[var(--ink-secondary)]"
              }`}
            >
              Dinas
            </span>
          </button>

          <button
            type="button"
            role="tab"
            id="tab-itinerary"
            aria-selected={activeTab === "itinerary"}
            aria-controls="panel-itinerary"
            onClick={() => setActiveTab("itinerary")}
            className={`tactile-squish flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-full border-2 px-3 py-1.5 text-xs font-bold ${
              activeTab === "itinerary"
                ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                : "border-transparent bg-transparent text-[var(--ink-secondary)] hover:bg-[var(--hero-tint)] hover:text-[var(--ink-primary)]"
            }`}
          >
            <CalendarPlus className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            <span>Itinerary</span>
          </button>
        </div>
      </nav>

      <SecurityPinModal
        open={securityModalOpen}
        onClose={() => setSecurityModalOpen(false)}
        onPinUpdated={() => triggerRefresh(true, true)}
      />
    </div>
  );
}
