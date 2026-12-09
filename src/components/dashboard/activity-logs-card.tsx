"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatIsoToWibDateTime } from "@/lib/timezone";
import type { ActivityLogEntry, ActivityLogType } from "@/lib/types";

interface ActivityLogsCardProps {
  logs: ActivityLogEntry[];
  className?: string;
}

type LogFilter = "all" | "attendance" | "dispatch";

function getLogCategory(type: ActivityLogType): "attendance" | "dispatch" | "system" {
  if (type === "attendance_confirmed" || type === "attendance_reset") {
    return "attendance";
  }
  if (
    type === "cron_morning" ||
    type === "cron_afternoon" ||
    type === "cron_urgent" ||
    type === "manual_reminder" ||
    type === "itinerary_sent"
  ) {
    return "dispatch";
  }
  return "system";
}

const DOT_COLOR_BY_CAT = {
  attendance: "bg-[var(--pastel-green-fg)]",
  dispatch: "bg-[var(--hero)]",
  system: "bg-[var(--ink-secondary)]",
} as const;

const RESULT_BADGE: Record<
  ActivityLogEntry["result"],
  { label: string; className: string }
> = {
  success: {
    label: "OK",
    className: "border-[var(--border-ink)] bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]",
  },
  skipped: {
    label: "Lewat",
    className: "border-[var(--border-dashed)] bg-[var(--surface-white)] text-[var(--ink-secondary)]",
  },
  partial: {
    label: "Sebagian",
    className: "border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] text-[var(--pastel-amber-fg)]",
  },
  error: {
    label: "Gagal",
    className: "border-[var(--border-ink)] bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]",
  },
};

export function ActivityLogsCard({ logs, className = "" }: ActivityLogsCardProps) {
  const [filter, setFilter] = useState<LogFilter>("all");
  const scrollContainerRef = useRef<HTMLUListElement | null>(null);

  const filteredLogs = useMemo(() => {
    if (filter === "all") return logs;
    return logs.filter((entry) => getLogCategory(entry.type) === filter);
  }, [logs, filter]);

  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [filter]);

  return (
    <section
      aria-labelledby="activity-logs-heading"
      className={`stationery-card flex h-full min-w-0 flex-col overflow-hidden p-4 sm:p-6 ${className}`}
    >
      <div className="flex shrink-0 flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2
              id="activity-logs-heading"
              className="font-display truncate text-base font-extrabold text-[var(--ink-primary)] sm:text-lg"
            >
              Aktivitas Terakhir
            </h2>
            <span className="font-mono-num inline-flex min-w-[2.1rem] shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-2 py-0.5 text-xs font-extrabold text-[var(--hero-dark)]">
              {filteredLogs.length}
            </span>
          </div>
        </div>

        <div
          className="grid w-full grid-cols-3 gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1"
          role="group"
          aria-label="Filter log aktivitas"
        >
          {(
            [
              { key: "all", label: "Semua" },
              { key: "attendance", label: "Absen" },
              { key: "dispatch", label: "Kirim" },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setFilter(item.key)}
              className={`tactile-squish min-h-[38px] whitespace-nowrap rounded-full px-2.5 text-xs font-extrabold ${
                filter === item.key
                  ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                  : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {filteredLogs.length === 0 ? (
        <div className="stationery-dashed-box mt-4 flex min-h-[200px] flex-1 items-center justify-center p-5 text-center text-xs font-medium text-[var(--ink-secondary)] lg:min-h-[280px]">
          {logs.length === 0
            ? "Belum ada aktivitas tercatat nih. Riwayat cron, konfirmasi, dan undangan bakal muncul di sini."
            : "Belum ada aktivitas di filter ini."}
        </div>
      ) : (
        <div className="relative mt-4 min-h-[260px] flex-1">
          <ul
            ref={scrollContainerRef}
            className="custom-scrollbar max-h-[420px] space-y-2 overflow-y-auto overscroll-y-contain pr-1.5 lg:absolute lg:inset-0 lg:max-h-none"
          >
            {filteredLogs.map((entry) => {
              const category = getLogCategory(entry.type);
              const badge = RESULT_BADGE[entry.result];
              return (
                <li
                  key={entry.id}
                  className="relative rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-3 pl-7"
                >
                  <span
                    aria-hidden="true"
                    className={`absolute top-4 left-3 h-2.5 w-2.5 rounded-full ${DOT_COLOR_BY_CAT[category]}`}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-[11px] font-bold text-[var(--ink-secondary)]">
                      {formatIsoToWibDateTime(entry.timestamp)}
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs font-semibold leading-relaxed text-[var(--ink-primary)]">
                    {entry.summary}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
