"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_UNIFORM_DAY_COLORS,
  getCellContrastStyles,
  normalizeHexColor,
  type UniformDayColors,
  type UniformDayKey,
} from "@/lib/schedule-colors";
import type {
  ExtraRoleColor,
  ScheduleDayEntry,
  ScheduleExportPreferences,
} from "@/lib/schedule-schema";

const INDONESIAN_MONTHS_UPPER = [
  "JANUARI",
  "FEBRUARI",
  "MARET",
  "APRIL",
  "MEI",
  "JUNI",
  "JULI",
  "AGUSTUS",
  "SEPTEMBER",
  "OKTOBER",
  "NOVEMBER",
  "DESEMBER",
] as const;

const WEEKDAY_HEADERS = [
  "MINGGU",
  "SENIN",
  "SELASA",
  "RABU",
  "KAMIS",
  "JUMAT",
  "SABTU",
] as const;

const EXTRA_ROLE_BADGE_STYLES: Record<ExtraRoleColor, { bg: string; border: string; text: string }> = {
  pink: {
    bg: "rgba(236, 72, 153, 0.92)",
    border: "rgba(251, 207, 232, 0.85)",
    text: "#ffffff",
  },
  blue: {
    bg: "rgba(14, 165, 233, 0.92)",
    border: "rgba(186, 230, 253, 0.85)",
    text: "#ffffff",
  },
  teal: {
    bg: "rgba(20, 184, 166, 0.92)",
    border: "rgba(153, 246, 228, 0.85)",
    text: "#ffffff",
  },
  amber: {
    bg: "rgba(245, 158, 11, 0.94)",
    border: "rgba(254, 243, 199, 0.85)",
    text: "#111827",
  },
  purple: {
    bg: "rgba(168, 85, 247, 0.92)",
    border: "rgba(233, 213, 255, 0.85)",
    text: "#ffffff",
  },
  none: {
    bg: "rgba(255, 255, 255, 0.16)",
    border: "rgba(255, 255, 255, 0.45)",
    text: "#ffffff",
  },
};

function getMonthCalendarMeta(monthYyyyMm: string) {
  const [yStr, mStr] = monthYyyyMm.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalSlots = firstDow + daysInMonth;
  const rowCount = Math.ceil(totalSlots / 7);
  const totalCells = rowCount * 7;
  const title = `${INDONESIAN_MONTHS_UPPER[month - 1] ?? ""} ${year}`;
  return { firstDow, daysInMonth, rowCount, totalCells, title };
}

export interface CanvaScheduleCanvasProps {
  month: string;
  days: ScheduleDayEntry[];
  colorMode: ScheduleExportPreferences["colorMode"];
  showExtraRole: boolean;
  format: ScheduleExportPreferences["format"];
  uniformDayColors?: UniformDayColors;
  selectedDay?: number | null;
  activeHeaderDay?: UniformDayKey | null;
  onSelectDay?: (day: ScheduleDayEntry) => void;
  onSelectHeaderDay?: (dayKey: UniformDayKey) => void;
  isExporting?: boolean;
  interactive?: boolean;
}

export function CanvaScheduleBoard({
  month,
  days,
  colorMode,
  showExtraRole,
  format,
  uniformDayColors = DEFAULT_UNIFORM_DAY_COLORS,
  selectedDay,
  activeHeaderDay,
  onSelectDay,
  onSelectHeaderDay,
  isExporting = false,
  interactive = true,
}: CanvaScheduleCanvasProps) {
  const isWallpaper = format === "wallpaper";
  const width = isWallpaper ? 1080 : 1600;
  const height = isWallpaper ? 1920 : 900;

  const { firstDow, daysInMonth, rowCount, totalCells, title } = useMemo(
    () => getMonthCalendarMeta(month),
    [month],
  );

  const dayMap = useMemo(() => {
    const map = new Map<number, ScheduleDayEntry>();
    for (const d of days) {
      map.set(d.day, d);
    }
    return map;
  }, [days]);

  const cells = useMemo(() => {
    const result: Array<{ slotIndex: number; colIndex: number; entry: ScheduleDayEntry | null }> = [];
    for (let i = 0; i < totalCells; i += 1) {
      const colIndex = i % 7;
      const dayNumber = i - firstDow + 1;
      if (dayNumber >= 1 && dayNumber <= daysInMonth) {
        result.push({
          slotIndex: i,
          colIndex,
          entry: dayMap.get(dayNumber) ?? null,
        });
      } else {
        result.push({
          slotIndex: i,
          colIndex,
          entry: null,
        });
      }
    }
    return result;
  }, [dayMap, daysInMonth, firstDow, totalCells]);

  const gridGap = 10;
  const headerHeight = isWallpaper ? 52 : 54;
  const cellHeight = isWallpaper ? (rowCount >= 6 ? 132 : 148) : rowCount >= 6 ? 98 : 114;

  return (
    <div
      style={{
        width: `${width}px`,
        height: `${height}px`,
        backgroundColor: "#051336",
        backgroundImage: [
          "radial-gradient(circle at 18% 22%, rgba(16, 56, 132, 0.58) 0%, rgba(5, 19, 54, 0) 54%)",
          "radial-gradient(circle at 82% 76%, rgba(122, 4, 72, 0.24) 0%, rgba(5, 19, 54, 0) 50%)",
          "radial-gradient(circle at 50% 45%, #081B47 0%, #051336 62%, #030C24 100%)",
        ].join(", "),
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: isWallpaper ? "flex-end" : "center",
        padding: isWallpaper ? "0 44px 130px 44px" : "40px 64px",
        boxSizing: "border-box",
        fontFamily: '"Outfit", "Plus Jakarta Sans", system-ui, sans-serif',
        userSelect: "none",
      }}
    >
      {/* Tekstur halus SVG inline (0 gambar eksternal -> bebas CORS saat ekspor PNG) */}
      <svg
        aria-hidden="true"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          opacity: 0.09,
        }}
      >
        <defs>
          <pattern id={`grid-dots-${format}`} width="32" height="32" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="#93C5FD" />
          </pattern>
        </defs>
        <rect width={width} height={height} fill={`url(#grid-dots-${format})`} />
      </svg>

      {isWallpaper ? (
        <div
          style={{
            position: "absolute",
            top: "120px",
            left: "44px",
            right: "44px",
            height: "420px",
            pointerEvents: "none",
          }}
        />
      ) : null}

      <div style={{ position: "relative", zIndex: 1, width: "100%" }}>
        <div
          style={{
            textAlign: "center",
            color: "#FFFFFF",
            fontWeight: 700,
            fontSize: isWallpaper ? "54px" : "46px",
            letterSpacing: "0.08em",
            lineHeight: 1.15,
            marginBottom: isWallpaper ? "32px" : "24px",
            textShadow: "0 4px 18px rgba(0, 0, 0, 0.35)",
          }}
        >
          {title}
        </div>

        {/* Header Hari (Dimulai dari MINGGU) */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            gap: `${gridGap}px`,
            marginBottom: `${gridGap}px`,
          }}
        >
          {WEEKDAY_HEADERS.map((label, colIdx) => {
            const dayKey = String(colIdx) as UniformDayKey;
            const bgColor = normalizeHexColor(
              uniformDayColors[dayKey],
              DEFAULT_UNIFORM_DAY_COLORS[dayKey],
            );
            const contrast = getCellContrastStyles(bgColor);
            const isHeaderSelected = !isExporting && activeHeaderDay === dayKey;
            const canClickHeader = !isExporting && interactive && Boolean(onSelectHeaderDay);

            const HeaderTag = canClickHeader ? "button" : "div";

            return (
              <HeaderTag
                key={label}
                {...(canClickHeader && onSelectHeaderDay
                  ? {
                      type: "button" as const,
                      onClick: () => onSelectHeaderDay(dayKey),
                      title: `Ubah warna seragam hari ${label}`,
                      "aria-label": `Ubah warna seragam hari ${label}`,
                    }
                  : {})}
                style={{
                  height: `${headerHeight}px`,
                  backgroundColor: bgColor,
                  border: isHeaderSelected
                    ? "2.5px solid #38BDF8"
                    : `1px solid ${contrast.borderColor}`,
                  borderRadius: "4px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: contrast.textColor,
                  fontWeight: 700,
                  fontSize: isWallpaper ? "17px" : "18px",
                  letterSpacing: "0.07em",
                  padding: 0,
                  margin: 0,
                  cursor: canClickHeader ? "pointer" : "default",
                  boxShadow: isHeaderSelected ? "0 0 0 3px rgba(56, 189, 248, 0.35)" : undefined,
                  transition: canClickHeader ? "filter 120ms ease" : undefined,
                }}
              >
                {label}
              </HeaderTag>
            );
          })}
        </div>

        {/* Grid Tanggal */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
            gap: `${gridGap}px`,
          }}
        >
          {cells.map((cell) => {
            const dayKey = String(cell.colIndex) as UniformDayKey;
            const columnDefaultColor = normalizeHexColor(
              uniformDayColors[dayKey],
              DEFAULT_UNIFORM_DAY_COLORS[dayKey],
            );
            const entry = cell.entry;
            const shift = entry?.shift ?? "";
            const isOffHighlight =
              colorMode === "highlight_off" && (shift === "L" || shift === "C");

            let bgColor = entry?.customColor
              ? normalizeHexColor(entry.customColor, columnDefaultColor)
              : columnDefaultColor;

            if (isOffHighlight && shift === "L") {
              bgColor = "#0B6E5C";
            } else if (isOffHighlight && shift === "C") {
              bgColor = "#8A5A00";
            }

            const contrast = getCellContrastStyles(bgColor);

            const needsAttention =
              !isExporting &&
              entry !== null &&
              (entry.confidence === "low" || entry.hasHandwrittenRevision);
            const isSelected =
              !isExporting && entry !== null && selectedDay === entry.day;

            const extraLabel = (entry?.extraRole?.trim() || entry?.note?.trim() || "");
            const hasExtraLabel = extraLabel.length > 0;
            const badgeStyle = hasExtraLabel
              ? entry?.extraRoleColor && entry.extraRoleColor !== "none"
                ? EXTRA_ROLE_BADGE_STYLES[entry.extraRoleColor]
                : contrast.isLight
                  ? {
                      bg: "rgba(15, 23, 42, 0.86)",
                      border: "rgba(15, 23, 42, 0.9)",
                      text: "#FFFFFF",
                    }
                  : {
                      bg: "rgba(255, 255, 255, 0.22)",
                      border: "rgba(255, 255, 255, 0.55)",
                      text: "#FFFFFF",
                    }
              : null;

            const cellStyle: React.CSSProperties = {
              height: `${cellHeight}px`,
              backgroundColor: bgColor,
              border: isSelected
                ? `2.5px solid ${contrast.isLight ? "#0284C7" : "#FFFFFF"}`
                : needsAttention
                  ? "2px solid #FACC15"
                  : `1px solid ${contrast.borderColor}`,
              borderRadius: "4px",
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: isSelected
                ? "0 0 0 3px rgba(56, 189, 248, 0.35)"
                : needsAttention
                  ? "inset 0 0 0 1px rgba(250, 204, 21, 0.35)"
                  : undefined,
              padding: 0,
              margin: 0,
              cursor: interactive && entry ? "pointer" : "default",
              transition: interactive ? "transform 120ms ease, filter 120ms ease" : undefined,
            };

            if (!entry) {
              return <div key={`empty-${cell.slotIndex}`} style={cellStyle} aria-hidden="true" />;
            }

            const Tag = interactive && onSelectDay ? "button" : "div";

            return (
              <Tag
                key={`day-${entry.day}`}
                {...(interactive && onSelectDay
                  ? {
                      type: "button" as const,
                      onClick: () => onSelectDay(entry),
                      "aria-label": `Tanggal ${entry.day}, shift ${entry.shift || "kosong"}`,
                    }
                  : {})}
                style={cellStyle}
              >
                {/* Angka tanggal di pojok kiri atas */}
                <span
                  style={{
                    position: "absolute",
                    top: "8px",
                    left: isWallpaper ? "10px" : "11px",
                    color: contrast.subTextColor,
                    fontSize: isWallpaper ? "20px" : "19px",
                    fontWeight: 600,
                    lineHeight: 1,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {entry.day}
                </span>

                {/* Titik kuning kecil penanda revisi/perlu dicek (hilang saat ekspor) */}
                {needsAttention ? (
                  <span
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      top: "8px",
                      right: "9px",
                      width: "9px",
                      height: "9px",
                      borderRadius: "9999px",
                      backgroundColor: "#FACC15",
                      boxShadow: "0 0 0 2px rgba(5, 19, 54, 0.65)",
                    }}
                  />
                ) : null}

                {/* Kode Shift di tengah kotak */}
                {shift ? (
                  <span
                    style={{
                      color: contrast.textColor,
                      fontSize: isWallpaper
                        ? shift.length > 1
                          ? "36px"
                          : "42px"
                        : shift.length > 1
                          ? "34px"
                          : "40px",
                      fontWeight: 800,
                      letterSpacing: "0.02em",
                      lineHeight: 1,
                      marginTop: showExtraRole && hasExtraLabel ? "-6px" : "6px",
                    }}
                  >
                    {shift}
                  </span>
                ) : null}

                {/* Badge Tugas Tambahan / Keterangan (opsional) */}
                {showExtraRole && hasExtraLabel && badgeStyle ? (
                  <span
                    style={{
                      position: "absolute",
                      zIndex: 2,
                      bottom: isWallpaper ? "7px" : "6px",
                      left: "50%",
                      transform: "translateX(-50%)",
                      maxWidth: "92%",
                      padding: isWallpaper ? "3px 7px" : "2px 7px",
                      borderRadius: "9999px",
                      backgroundColor: badgeStyle.bg,
                      border: `1px solid ${badgeStyle.border}`,
                      color: badgeStyle.text,
                      fontSize: isWallpaper ? "12px" : "11.5px",
                      fontWeight: 700,
                      lineHeight: 1.15,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      textAlign: "center",
                    }}
                  >
                    {extraLabel}
                  </span>
                ) : null}
              </Tag>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ResponsiveCanvaSchedulePreview(props: CanvaScheduleCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);

  const canonicalWidth = props.format === "wallpaper" ? 1080 : 1600;
  const canonicalHeight = props.format === "wallpaper" ? 1920 : 900;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      setContainerWidth(el.clientWidth);
    };
    update();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", update);
      return () => window.removeEventListener("resize", update);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [props.format]);

  const scale = containerWidth > 0 ? Math.min(1, containerWidth / canonicalWidth) : 0.25;
  const scaledHeight = Math.ceil(canonicalHeight * scale);

  return (
    <div
      ref={containerRef}
      className="relative w-full overflow-hidden rounded-xl border border-slate-700/60 bg-[#051336] shadow-lg"
      style={{
        height: containerWidth > 0 ? `${scaledHeight}px` : undefined,
        aspectRatio: containerWidth > 0 ? undefined : `${canonicalWidth} / ${canonicalHeight}`,
      }}
    >
      <div
        style={{
          width: `${canonicalWidth}px`,
          height: `${canonicalHeight}px`,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      >
        <CanvaScheduleBoard {...props} />
      </div>
    </div>
  );
}
