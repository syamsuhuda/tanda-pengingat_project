"use client";

import { toCanvas } from "html-to-image";
import {
  DEFAULT_UNIFORM_DAY_COLORS,
  formatPrincessScheduleTitle,
  getCellContrastStyles,
  normalizeHexColor,
  type UniformDayColors,
  type UniformDayKey,
} from "./schedule-colors";
import type {
  ExtraRoleColor,
  ScheduleDayEntry,
  ScheduleExportPreferences,
} from "./schedule-schema";

export interface ScheduleFallbackRenderData {
  month: string;
  days: ScheduleDayEntry[];
  colorMode: ScheduleExportPreferences["colorMode"];
  showExtraRole: boolean;
  format: ScheduleExportPreferences["format"];
  uniformDayColors: UniformDayColors;
}

export interface GenerateScheduleImageOptions {
  node: HTMLElement | null;
  width: number;
  height: number;
  maxBytes?: number;
  fallbackRenderData: ScheduleFallbackRenderData;
}

export interface GeneratedScheduleImageResult {
  blob: Blob;
  mimeType: "image/png" | "image/jpeg";
  fileExtension: "png" | "jpg";
}

const DEFAULT_MAX_BYTES = 3.8 * 1024 * 1024; // 3.8 MB aman di bawah batas 4.5 MB Vercel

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
    bg: "rgba(255, 255, 255, 0.22)",
    border: "rgba(255, 255, 255, 0.55)",
    text: "#ffffff",
  },
};

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  type: "image/png" | "image/jpeg",
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function renderScheduleOnPureCanvas2D(
  width: number,
  height: number,
  data: ScheduleFallbackRenderData,
): HTMLCanvasElement {
  const pixelRatio = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * pixelRatio;
  canvas.height = height * pixelRatio;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context tidak tersedia.");
  }

  ctx.scale(pixelRatio, pixelRatio);

  const isWallpaper = data.format === "wallpaper";
  const fontFamily = '"Outfit", "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';

  // Background navy gelap pekat + radial gradient lembut
  ctx.fillStyle = "#051336";
  ctx.fillRect(0, 0, width, height);

  const rad1 = ctx.createRadialGradient(
    width * 0.18,
    height * 0.22,
    0,
    width * 0.18,
    height * 0.22,
    width * 0.65,
  );
  rad1.addColorStop(0, "rgba(16, 56, 132, 0.58)");
  rad1.addColorStop(1, "rgba(5, 19, 54, 0)");
  ctx.fillStyle = rad1;
  ctx.fillRect(0, 0, width, height);

  const rad2 = ctx.createRadialGradient(
    width * 0.82,
    height * 0.76,
    0,
    width * 0.82,
    height * 0.76,
    width * 0.6,
  );
  rad2.addColorStop(0, "rgba(122, 4, 72, 0.24)");
  rad2.addColorStop(1, "rgba(5, 19, 54, 0)");
  ctx.fillStyle = rad2;
  ctx.fillRect(0, 0, width, height);

  const [yStr, mStr] = data.month.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const rowCount = Math.ceil((firstDow + daysInMonth) / 7);
  const title = formatPrincessScheduleTitle(data.month);

  const gridGap = 10;
  const headerHeight = isWallpaper ? 52 : 54;
  const cellHeight = isWallpaper ? (rowCount >= 6 ? 132 : 148) : rowCount >= 6 ? 98 : 114;
  const paddingX = isWallpaper ? 44 : 64;
  const contentWidth = width - paddingX * 2;
  const colWidth = (contentWidth - gridGap * 6) / 7;

  let titleFontSize = isWallpaper ? 40 : 44;
  const maxTitleWidth = isWallpaper ? contentWidth - 48 : contentWidth - 24;
  ctx.font = `700 ${titleFontSize}px ${fontFamily}`;
  while (titleFontSize > 26 && ctx.measureText(title).width > maxTitleWidth) {
    titleFontSize -= 2;
    ctx.font = `700 ${titleFontSize}px ${fontFamily}`;
  }

  const titleMarginBottom = isWallpaper ? 28 : 24;
  const totalGridBlockHeight =
    titleFontSize * 1.15 +
    titleMarginBottom +
    headerHeight +
    gridGap +
    rowCount * cellHeight +
    (rowCount - 1) * gridGap;

  const blockStartY = isWallpaper
    ? height - 130 - totalGridBlockHeight
    : (height - totalGridBlockHeight) / 2;

  // Judul Bulan + Tahun (Title Case)
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `700 ${titleFontSize}px ${fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(title, width / 2, blockStartY + titleFontSize * 0.55, maxTitleWidth);

  const headerStartY = blockStartY + titleFontSize * 1.15 + titleMarginBottom;

  // Header Hari MINGGU..SABTU
  for (let colIdx = 0; colIdx < 7; colIdx += 1) {
    const dayKey = String(colIdx) as UniformDayKey;
    const bgColor = normalizeHexColor(
      data.uniformDayColors[dayKey],
      DEFAULT_UNIFORM_DAY_COLORS[dayKey],
    );
    const contrast = getCellContrastStyles(bgColor);
    const x = paddingX + colIdx * (colWidth + gridGap);

    drawRoundedRect(ctx, x, headerStartY, colWidth, headerHeight, 4);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = contrast.borderColor;
    ctx.stroke();

    ctx.fillStyle = contrast.textColor;
    ctx.font = `700 ${isWallpaper ? 17 : 18}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(WEEKDAY_HEADERS[colIdx]!, x + colWidth / 2, headerStartY + headerHeight / 2);
  }

  // Grid Tanggal
  const dayMap = new Map<number, ScheduleDayEntry>();
  for (const d of data.days) {
    dayMap.set(d.day, d);
  }

  const gridStartY = headerStartY + headerHeight + gridGap;
  const totalCells = rowCount * 7;

  for (let i = 0; i < totalCells; i += 1) {
    const colIdx = i % 7;
    const rowIdx = Math.floor(i / 7);
    const dayNumber = i - firstDow + 1;
    const entry =
      dayNumber >= 1 && dayNumber <= daysInMonth ? (dayMap.get(dayNumber) ?? null) : null;

    const dayKey = String(colIdx) as UniformDayKey;
    const columnDefaultColor = normalizeHexColor(
      data.uniformDayColors[dayKey],
      DEFAULT_UNIFORM_DAY_COLORS[dayKey],
    );
    const shift = entry?.shift ?? "";
    const isOffHighlight =
      data.colorMode === "highlight_off" && (shift === "L" || shift === "C");

    let bgColor = entry?.customColor
      ? normalizeHexColor(entry.customColor, columnDefaultColor)
      : columnDefaultColor;

    if (isOffHighlight && shift === "L") {
      bgColor = "#0B6E5C";
    } else if (isOffHighlight && shift === "C") {
      bgColor = "#8A5A00";
    }

    const contrast = getCellContrastStyles(bgColor);
    const x = paddingX + colIdx * (colWidth + gridGap);
    const y = gridStartY + rowIdx * (cellHeight + gridGap);

    drawRoundedRect(ctx, x, y, colWidth, cellHeight, 4);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = contrast.borderColor;
    ctx.stroke();

    if (!entry) continue;

    // Angka Tanggal di pojok kiri atas
    ctx.fillStyle = contrast.subTextColor;
    ctx.font = `600 ${isWallpaper ? 20 : 19}px ${fontFamily}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(String(entry.day), x + (isWallpaper ? 10 : 11), y + 8);

    const extraLabel = entry.extraRole?.trim() || entry.note?.trim() || "";
    const hasExtraLabel = data.showExtraRole && extraLabel.length > 0;

    // Kode Shift di tengah kotak
    if (shift) {
      const shiftFontSize = isWallpaper
        ? shift.length > 1
          ? 36
          : 42
        : shift.length > 1
          ? 34
          : 40;
      ctx.fillStyle = contrast.textColor;
      ctx.font = `800 ${shiftFontSize}px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const centerY = y + cellHeight / 2 + (hasExtraLabel ? -6 : 4);
      ctx.fillText(shift, x + colWidth / 2, centerY);
    }

    // Badge Tugas Tambahan / Keterangan
    if (hasExtraLabel) {
      const badgeStyle =
        entry.extraRoleColor && entry.extraRoleColor !== "none"
          ? EXTRA_ROLE_BADGE_STYLES[entry.extraRoleColor]
          : contrast.isLight
            ? {
                bg: "rgba(15, 23, 42, 0.86)",
                border: "rgba(15, 23, 42, 0.9)",
                text: "#FFFFFF",
              }
            : EXTRA_ROLE_BADGE_STYLES.none;

      const badgeFontSize = isWallpaper ? 12 : 11.5;
      ctx.font = `700 ${badgeFontSize}px ${fontFamily}`;

      const maxBadgeW = colWidth * 0.92;
      let displayLabel = extraLabel;
      while (
        displayLabel.length > 3 &&
        ctx.measureText(displayLabel).width + 14 > maxBadgeW
      ) {
        displayLabel = `${displayLabel.slice(0, -2)}…`;
      }

      const pillW = Math.min(maxBadgeW, ctx.measureText(displayLabel).width + 14);
      const pillH = isWallpaper ? 20 : 18;
      const pillX = x + (colWidth - pillW) / 2;
      const pillY = y + cellHeight - pillH - (isWallpaper ? 7 : 6);

      drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fillStyle = badgeStyle.bg;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = badgeStyle.border;
      ctx.stroke();

      ctx.fillStyle = badgeStyle.text;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(displayLabel, x + colWidth / 2, pillY + pillH / 2 + 0.5);
    }
  }

  return canvas;
}

async function waitForRenderStability(): Promise<void> {
  if (typeof document !== "undefined" && "fonts" in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Abaikan jika browser memblokir promise fonts.ready
    }
  }
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function ensureBlobUnderLimit(
  canvas: HTMLCanvasElement,
  initialPngBlob: Blob,
  maxBytes: number,
): Promise<GeneratedScheduleImageResult> {
  if (initialPngBlob.size <= maxBytes) {
    return {
      blob: initialPngBlob,
      mimeType: "image/png",
      fileExtension: "png",
    };
  }

  const jpegBlob = await canvasToBlobAsync(canvas, "image/jpeg", 0.92);
  if (jpegBlob && jpegBlob.size <= maxBytes) {
    return {
      blob: jpegBlob,
      mimeType: "image/jpeg",
      fileExtension: "jpg",
    };
  }

  const scaledCanvas = document.createElement("canvas");
  scaledCanvas.width = Math.max(1, Math.round(canvas.width * 0.75));
  scaledCanvas.height = Math.max(1, Math.round(canvas.height * 0.75));
  const sCtx = scaledCanvas.getContext("2d");
  if (sCtx) {
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = "high";
    sCtx.drawImage(canvas, 0, 0, scaledCanvas.width, scaledCanvas.height);
    const scaledJpeg = await canvasToBlobAsync(scaledCanvas, "image/jpeg", 0.9);
    if (scaledJpeg) {
      return {
        blob: scaledJpeg,
        mimeType: "image/jpeg",
        fileExtension: "jpg",
      };
    }
  }

  return {
    blob: jpegBlob ?? initialPngBlob,
    mimeType: jpegBlob ? "image/jpeg" : "image/png",
    fileExtension: jpegBlob ? "jpg" : "png",
  };
}

export async function generateScheduleImageBlob(
  options: GenerateScheduleImageOptions,
): Promise<GeneratedScheduleImageResult> {
  const { node, width, height, maxBytes = DEFAULT_MAX_BYTES, fallbackRenderData } = options;

  await waitForRenderStability();

  // Lapis 1: html-to-image toCanvas (Primary, tanpa cacheBust)
  if (node) {
    try {
      const canvas = await toCanvas(node, {
        width,
        height,
        pixelRatio: 2,
        skipAutoScale: true,
        backgroundColor: "#06112B",
        filter: (el) => el.tagName !== "LINK",
      });
      if (canvas.width > 0 && canvas.height > 0) {
        const blob = await canvasToBlobAsync(canvas, "image/png");
        if (blob && blob.size > 1000) {
          return ensureBlobUnderLimit(canvas, blob, maxBytes);
        }
      }
    } catch (err) {
      console.warn("[Schedule Export] Lapis 1 (toCanvas) gagal, mencoba Lapis 2 (skipFonts):", err);
    }

    // Lapis 2: html-to-image toCanvas dengan skipFonts: true (CORS-Proof Fallback)
    try {
      const canvas = await toCanvas(node, {
        width,
        height,
        pixelRatio: 2,
        skipAutoScale: true,
        skipFonts: true,
        backgroundColor: "#06112B",
      });
      if (canvas.width > 0 && canvas.height > 0) {
        const blob = await canvasToBlobAsync(canvas, "image/png");
        if (blob && blob.size > 1000) {
          return ensureBlobUnderLimit(canvas, blob, maxBytes);
        }
      }
    } catch (err) {
      console.warn("[Schedule Export] Lapis 2 (skipFonts) gagal, memakai Lapis 3 (Canvas 2D):", err);
    }
  }

  // Lapis 3: Pure HTML5 Canvas 2D Renderer (100% Anti-Gagal)
  const fallbackCanvas = renderScheduleOnPureCanvas2D(width, height, fallbackRenderData);
  const fallbackBlob = await canvasToBlobAsync(fallbackCanvas, "image/png");
  if (!fallbackBlob) {
    throw new Error("Browser tidak mendukung pembuatan file gambar dari kanvas.");
  }
  return ensureBlobUnderLimit(fallbackCanvas, fallbackBlob, maxBytes);
}
