export type ImageRotationDeg = 0 | 90 | 180 | 270;

const DEFAULT_MAX_BYTES_PER_IMAGE = 1.7 * 1024 * 1024; // 1.7 MB (aman untuk 2 foto <= 3.4 MB < 4.5 MB Vercel)
const QUALITY_STEPS = [0.92, 0.88, 0.82] as const;

export function isExcelScheduleFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

function loadImageElement(file: File): Promise<{
  img: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Gagal membaca file foto. Coba pilih ulang fotonya."));
    };
    img.src = objectUrl;
  });
}

export async function readImageDimensions(
  file: File,
): Promise<{ width: number; height: number }> {
  const loaded = await loadImageElement(file);
  try {
    return { width: loaded.width, height: loaded.height };
  } finally {
    loaded.cleanup();
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", quality);
  });
}

export async function compressScheduleFileForUpload(
  file: File,
  options?: {
    rotationDeg?: ImageRotationDeg;
    maxLongestEdgePx?: number;
    maxBytes?: number;
  },
): Promise<File> {
  if (isExcelScheduleFile(file)) {
    return file;
  }

  const rotationDeg = options?.rotationDeg ?? 0;
  const maxLongestEdgePx = options?.maxLongestEdgePx ?? 2800;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES_PER_IMAGE;

  const loaded = await loadImageElement(file);
  try {
    const isQuarterTurn = rotationDeg === 90 || rotationDeg === 270;
    const rotatedWidth = isQuarterTurn ? loaded.height : loaded.width;
    const rotatedHeight = isQuarterTurn ? loaded.width : loaded.height;

    const longestEdge = Math.max(rotatedWidth, rotatedHeight);
    const scale = longestEdge > maxLongestEdgePx ? maxLongestEdgePx / longestEdge : 1;

    const targetWidth = Math.max(1, Math.round(rotatedWidth * scale));
    const targetHeight = Math.max(1, Math.round(rotatedHeight * scale));

    const drawWidth = Math.max(1, Math.round(loaded.width * scale));
    const drawHeight = Math.max(1, Math.round(loaded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return file;
    }

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    ctx.save();
    ctx.translate(targetWidth / 2, targetHeight / 2);
    ctx.rotate((rotationDeg * Math.PI) / 180);
    ctx.drawImage(loaded.img, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    ctx.restore();

    let bestBlob: Blob | null = null;
    for (const quality of QUALITY_STEPS) {
      const candidate = await canvasToJpegBlob(canvas, quality);
      if (!candidate) continue;
      bestBlob = candidate;
      if (candidate.size <= maxBytes) {
        break;
      }
    }

    if (!bestBlob) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, "") || "jadwal";
    return new File([bestBlob], `${baseName}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now(),
    });
  } finally {
    loaded.cleanup();
  }
}
