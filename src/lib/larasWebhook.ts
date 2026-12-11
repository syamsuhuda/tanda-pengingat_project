import type { ScheduleSyncPayload } from "./scheduleSync";

export interface LarasWebhookNotifyOptions {
  webhookUrl?: string | null;
  syncSecret?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
}

export interface LarasWebhookNotifyResult {
  sent: boolean;
  skipped?: boolean;
  reason?: "not_configured" | "anti_loop" | "invalid_url" | "http_error" | "network_error";
  status?: number;
  attempts: number;
}

const DEFAULT_TIMEOUT_MS = 4000;
const DEFAULT_RETRY_DELAY_MS = 400;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Mengirim push webhook perubahan jadwal dari tanda-dashboard ke laras-app.
 * - Anti-loop: perubahan bersumber dari 'laras-app' tidak pernah dipantulkan balik.
 * - Graceful no-op bila LARAS_WEBHOOK_URL atau LARAS_SYNC_SECRET belum diset.
 * - Timeout ketat 4 detik + 1x retry ringan (backoff 400ms) khusus error jaringan/5xx.
 * - Tidak pernah melempar exception agar tidak mengganggu alur simpan jadwal utama.
 */
export async function notifyLarasScheduleChanged(
  payload: ScheduleSyncPayload,
  options?: LarasWebhookNotifyOptions,
): Promise<LarasWebhookNotifyResult> {
  if (payload.source === "laras-app") {
    return { sent: false, skipped: true, reason: "anti_loop", attempts: 0 };
  }

  const webhookUrl = (
    options?.webhookUrl !== undefined ? options.webhookUrl : process.env.LARAS_WEBHOOK_URL
  )?.trim();
  const syncSecret = (
    options?.syncSecret !== undefined ? options.syncSecret : process.env.LARAS_SYNC_SECRET
  )?.trim();

  if (!webhookUrl || !syncSecret) {
    return { sent: false, skipped: true, reason: "not_configured", attempts: 0 };
  }

  if (!isValidHttpUrl(webhookUrl)) {
    return { sent: false, skipped: true, reason: "invalid_url", attempts: 0 };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryDelayMs = options?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const body = JSON.stringify(payload);

  const maxAttempts = 2;
  let lastStatus: number | undefined;
  let lastReason: LarasWebhookNotifyResult["reason"] = "network_error";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await fetchFn(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-sync-secret": syncSecret,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) {
        return { sent: true, status: response.status, attempts: attempt };
      }

      lastStatus = response.status;
      lastReason = "http_error";

      // Hanya retry jika 5xx; respons 4xx tidak di-retry.
      if (response.status < 500 || attempt >= maxAttempts) {
        return {
          sent: false,
          reason: lastReason,
          status: lastStatus,
          attempts: attempt,
        };
      }
    } catch {
      lastReason = "network_error";
      if (attempt >= maxAttempts) {
        return {
          sent: false,
          reason: lastReason,
          attempts: attempt,
        };
      }
    }

    if (retryDelayMs > 0) {
      await sleepMs(retryDelayMs);
    }
  }

  return {
    sent: false,
    reason: lastReason,
    status: lastStatus,
    attempts: maxAttempts,
  };
}
