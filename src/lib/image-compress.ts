export type ImageRotationDeg = 0 | 90 | 180 | 270;

const DEFAULT_MAX_LONGEST_EDGE_PX = 2048; // Ideal 1600-2048px: tajam untuk tabel 31 kolom bertulisan kecil tanpa boros payload
const DEFAULT_MAX_BYTES_PER_IMAGE = 1.7 * 1024 * 1024; // 1.7 MB (aman untuk 2 foto <= 3.4 MB < 4.5 MB Vercel)
const QUALITY_STEPS = [0.86, 0.84, 0.82, 0.78] as const;

export function isExcelScheduleFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith(".xlsx") ||
    file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
}

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

function loadHtmlImageElement(file: File): Promise<DecodedImageSource> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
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

// Dekode foto dengan menghormati orientasi EXIF secara eksplisit (mencegah foto HP terputar 90 derajat).
async function decodeImageWithExifOrientation(file: File): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback aman ke HTMLImageElement bila browser/format tidak mendukung opsi createImageBitmap.
    }
  }
  return loadHtmlImageElement(file);
}

export async function readImageDimensions(
  file: File,
): Promise<{ width: number; height: number }> {
  const loaded = await decodeImageWithExifOrientation(file);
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
  const maxLongestEdgePx = options?.maxLongestEdgePx ?? DEFAULT_MAX_LONGEST_EDGE_PX;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES_PER_IMAGE;

  const loaded = await decodeImageWithExifOrientation(file);
  try {
    const isQuarterTurn = rotationDeg === 90 || rotationDeg === 270;
    const rotatedWidth = isQuarterTurn ? loaded.height : loaded.width;
    const rotatedHeight = isQuarterTurn ? loaded.width : loaded.height;

    const longestEdge = Math.max(rotatedWidth, rotatedHeight);
    // Jangan pernah upscale foto yang resolusinya sudah lebih kecil dari maxLongestEdgePx.
    const scale = longestEdge > maxLongestEdgePx ? maxLongestEdgePx / longestEdge : 1;

    const targetWidth = Math.max(1, Math.round(rotatedWidth * scale));
    const targetHeight = Math.max(1, Math.round(rotatedHeight * scale));

    const drawWidth = Math.max(1, Math.round(loaded.width * scale));
    const drawHeight = Math.max(1, Math.round(loaded.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    // Pertahankan warna penuh RGB (JANGAN grayscale) agar warna sel Libur/Cuti/PJ Shift tetap terbaca OCR.
    const ctx = canvas.getContext("2d", { alpha: false });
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
    ctx.drawImage(loaded.source, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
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
