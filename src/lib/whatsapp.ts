export interface WhatsAppGatewayHealth {
  configured: boolean;
  ok: boolean;
  paused: boolean;
  outboundEnabled: boolean;
  healthState: "ok" | "paused" | "error";
  status: "connected" | "paused" | "pairing" | "disconnected" | "unconfigured" | "error";
  label: string;
  detail: string;
  uptimeSec: number | null;
  connectedAt: string | null;
  memoryMb: number | null;
  lastError: string | null;
}

export interface WhatsAppSendResult {
  ok: boolean;
  to: string;
  messageId?: string;
  mentionedCount?: number;
  paused?: boolean;
  error?: string;
}

export interface WhatsAppSendOptions {
  mentionAll?: boolean;
  mentions?: string[];
}

export interface WhatsAppSendParams extends WhatsAppSendOptions {
  to: string;
  message: string;
}

export interface WhatsAppGroup {
  id: string;
  subject: string;
  participantsCount: number;
  announce: boolean;
  isBotAdmin: boolean;
}

export interface WhatsAppGroupParticipant {
  id: string;
  phone: string | null;
  lid: string | null;
  name: string | null;
  admin: string | null;
  isBot: boolean;
}

export type FetchWhatsAppGroupsResult =
  | {
      ok: true;
      cached: boolean;
      retryAfterSec: number;
      groups: WhatsAppGroup[];
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryAfterSec?: number;
    };

export type FetchWhatsAppGroupParticipantsResult =
  | {
      ok: true;
      groupId: string;
      subject?: string;
      participants: WhatsAppGroupParticipant[];
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

function assertServerOnly(): void {
  if (typeof window !== "undefined") {
    throw new Error("Modul WhatsApp hanya boleh diakses dari sisi server.");
  }
}

function getWhatsAppConfig(): { baseUrl: string; apiKey: string } | null {
  assertServerOnly();
  const rawUrl = process.env.WA_GATEWAY_URL?.trim() ?? "";
  const apiKey = process.env.WA_API_KEY?.trim() ?? "";

  if (!rawUrl || !apiKey) {
    return null;
  }

  const cleanUrl = rawUrl.replace(/\/+$/, "");
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
  } catch {
    return null;
  }

  return { baseUrl: cleanUrl, apiKey };
}

function sanitizeGatewayErrorMessage(raw: unknown, fallback: string): string {
  const text =
    raw instanceof Error
      ? raw.message
      : typeof raw === "string"
        ? raw
        : fallback;

  const cleaned = text
    .replace(/https?:\/\/[^\s]+/gi, "[gateway]")
    .replace(/(x-api-key|bearer)\s*[:=]?\s*[A-Za-z0-9._-]+/gi, "[REDACTED]")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) {
    return fallback;
  }

  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}...` : cleaned;
}

/**
 * Membersihkan nomor telepon dan menormalkan awalan lokal Indonesia (0/8) ke format 628xxx.
 */
export function normalizeIndonesianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) {
    return "";
  }
  if (digits.startsWith("0")) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith("8")) {
    return `62${digits}`;
  }
  return digits;
}

/**
 * Memvalidasi format nomor WhatsApp Indonesia (diawali 628, panjang total 10-15 digit).
 */
export function isValidIndonesianPhone(normalized: string): boolean {
  return /^628\d{7,12}$/.test(normalized);
}

export function isWhatsAppGroupJid(target: string): boolean {
  return target.trim().endsWith("@g.us");
}

export function isWhatsAppConfigured(): boolean {
  return getWhatsAppConfig() !== null;
}

function formatGatewayUptimeShort(uptimeSec: number | null): string | null {
  if (uptimeSec === null || uptimeSec < 0) return null;
  const totalMinutes = Math.floor(uptimeSec / 60);
  if (totalMinutes < 1) return `${uptimeSec} dtk`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} mnt`;
  if (mins === 0) return `${hours} jam`;
  return `${hours} jam ${mins} mnt`;
}

function buildConnectedMetricsDetail(uptimeSec: number | null, memoryMb: number | null): string {
  const parts: string[] = [];
  const uptimeText = formatGatewayUptimeShort(uptimeSec);
  if (uptimeText) parts.push(`Uptime ${uptimeText}`);
  if (memoryMb !== null) parts.push(`RAM ${memoryMb} MB`);
  return parts.length > 0 ? parts.join(" · ") : "Terhubung";
}

function parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  return null;
}

export async function getWhatsAppGatewayHealth(): Promise<WhatsAppGatewayHealth> {
  const config = getWhatsAppConfig();
  if (!config) {
    return {
      configured: false,
      ok: false,
      paused: false,
      outboundEnabled: true,
      healthState: "error",
      status: "unconfigured",
      label: "Belum Dikonfigurasi",
      detail: "WA_GATEWAY_URL / WA_API_KEY belum diatur.",
      uptimeSec: null,
      connectedAt: null,
      memoryMb: null,
      lastError: null,
    };
  }

  try {
    const response = await fetch(`${config.baseUrl}/health`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(4500),
    });

    if (!response.ok) {
      return {
        configured: true,
        ok: false,
        paused: false,
        outboundEnabled: true,
        healthState: "error",
        status: "error",
        label: "Terputus",
        detail: `Gateway error (HTTP ${response.status})`,
        uptimeSec: null,
        connectedAt: null,
        memoryMb: null,
        lastError: `HTTP ${response.status}`,
      };
    }

    const payload = (await response.json()) as {
      ok?: unknown;
      status?: unknown;
      lastError?: unknown;
      uptimeSec?: unknown;
      uptimeSeconds?: unknown;
      uptime?: unknown;
      connectedAt?: unknown;
      memoryMb?: unknown;
      memory?: { rssMb?: unknown } | null;
      outboundEnabled?: unknown;
      botState?: { outboundEnabled?: unknown } | null;
    };

    const gatewayStatus =
      typeof payload.status === "string" ? payload.status.trim().toLowerCase() : "unknown";
    const isConnected = gatewayStatus === "connected" && payload.ok !== false;
    const isConflict = gatewayStatus === "conflict";
    const isPairing =
      gatewayStatus === "pairing" ||
      gatewayStatus === "connecting" ||
      gatewayStatus === "qr" ||
      gatewayStatus === "waiting_qr";

    const rawOutbound =
      payload.botState && typeof payload.botState === "object"
        ? payload.botState.outboundEnabled
        : payload.outboundEnabled;
    // Perlakukan undefined sebagai true demi backward compatibility.
    const outboundEnabled = rawOutbound === false ? false : true;

    const rawUptime =
      parseFiniteNumber(payload.uptimeSec) ??
      parseFiniteNumber(payload.uptimeSeconds) ??
      parseFiniteNumber(payload.uptime);
    const uptimeSec = rawUptime !== null ? Math.max(0, Math.floor(rawUptime)) : null;

    const connectedAt = typeof payload.connectedAt === "string" ? payload.connectedAt : null;

    const rawMemory =
      parseFiniteNumber(payload.memoryMb) ??
      (payload.memory && typeof payload.memory === "object"
        ? parseFiniteNumber(payload.memory.rssMb)
        : null);
    const memoryMb = rawMemory !== null ? Math.max(0, Math.round(rawMemory)) : null;

    const lastError =
      typeof payload.lastError === "string" && payload.lastError.trim()
        ? sanitizeGatewayErrorMessage(payload.lastError, "Koneksi WA terputus")
        : null;

    if (isConnected && !outboundEnabled) {
      return {
        configured: true,
        ok: false,
        paused: true,
        outboundEnabled: false,
        healthState: "paused",
        status: "paused",
        label: "Dijeda",
        detail:
          memoryMb !== null
            ? `Dijeda via /bot off · RAM ${memoryMb} MB`
            : "Dijeda via /bot off",
        uptimeSec,
        connectedAt,
        memoryMb,
        lastError: null,
      };
    }

    if (isConnected) {
      return {
        configured: true,
        ok: true,
        paused: false,
        outboundEnabled: true,
        healthState: "ok",
        status: "connected",
        label: "Terhubung",
        detail: buildConnectedMetricsDetail(uptimeSec, memoryMb),
        uptimeSec,
        connectedAt,
        memoryMb,
        lastError,
      };
    }

    if (isConflict) {
      return {
        configured: true,
        ok: false,
        paused: false,
        outboundEnabled,
        healthState: "error",
        status: "disconnected",
        label: "Terputus",
        detail: "Sesi konflik (440)",
        uptimeSec,
        connectedAt,
        memoryMb,
        lastError: lastError ?? "Sesi konflik (440)",
      };
    }

    if (isPairing) {
      return {
        configured: true,
        ok: false,
        paused: false,
        outboundEnabled,
        healthState: "error",
        status: "pairing",
        label: "Terputus",
        detail:
          gatewayStatus === "connecting"
            ? "Menyambungkan ke WhatsApp..."
            : "Menunggu scan QR / pairing",
        uptimeSec,
        connectedAt,
        memoryMb,
        lastError,
      };
    }

    return {
      configured: true,
      ok: false,
      paused: false,
      outboundEnabled,
      healthState: "error",
      status: "disconnected",
      label: "Terputus",
      detail: lastError ?? "Koneksi WA terputus",
      uptimeSec,
      connectedAt,
      memoryMb,
      lastError,
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      configured: true,
      ok: false,
      paused: false,
      outboundEnabled: true,
      healthState: "error",
      status: "error",
      label: "Terputus",
      detail: isTimeout ? "Gateway tidak merespons" : "Gateway tidak terjangkau",
      uptimeSec: null,
      connectedAt: null,
      memoryMb: null,
      lastError: isTimeout ? "Gateway tidak merespons" : "Network error",
    };
  }
}

export async function fetchWhatsAppGroups(options?: {
  refresh?: boolean;
}): Promise<FetchWhatsAppGroupsResult> {
  const config = getWhatsAppConfig();
  if (!config) {
    return {
      ok: false,
      status: 503,
      error: "WhatsApp Gateway belum dikonfigurasi di server (WA_GATEWAY_URL / WA_API_KEY).",
    };
  }

  const refreshQuery = options?.refresh ? "?refresh=1" : "";

  try {
    const response = await fetch(`${config.baseUrl}/groups${refreshQuery}`, {
      method: "GET",
      headers: {
        "x-api-key": config.apiKey,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });

    let payload: {
      ok?: unknown;
      cached?: unknown;
      retryAfterSec?: unknown;
      groups?: unknown;
      error?: unknown;
      message?: unknown;
    } | null = null;

    try {
      payload = (await response.json()) as {
        ok?: unknown;
        cached?: unknown;
        retryAfterSec?: unknown;
        groups?: unknown;
        error?: unknown;
        message?: unknown;
      };
    } catch {
      payload = null;
    }

    const retryAfterSec =
      typeof payload?.retryAfterSec === "number" && Number.isFinite(payload.retryAfterSec)
        ? Math.max(0, Math.ceil(payload.retryAfterSec))
        : 0;

    if (!response.ok || payload?.ok === false) {
      const serverErr =
        (typeof payload?.error === "string" && payload.error) ||
        (typeof payload?.message === "string" && payload.message) ||
        `Gateway mengembalikan status HTTP ${response.status}.`;
      return {
        ok: false,
        status: response.status || 502,
        error: sanitizeGatewayErrorMessage(serverErr, "Gagal memuat daftar grup WhatsApp."),
        ...(retryAfterSec > 0 ? { retryAfterSec } : {}),
      };
    }

    const rawGroups = Array.isArray(payload?.groups) ? payload.groups : [];
    const groups: WhatsAppGroup[] = rawGroups
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        id: typeof item.id === "string" ? item.id.trim() : "",
        subject:
          typeof item.subject === "string" && item.subject.trim()
            ? item.subject.trim()
            : "Grup Tanpa Nama",
        participantsCount:
          typeof item.participantsCount === "number" && Number.isFinite(item.participantsCount)
            ? Math.max(0, Math.floor(item.participantsCount))
            : 0,
        announce: item.announce === true,
        isBotAdmin: item.isBotAdmin === true,
      }))
      .filter((group) => isWhatsAppGroupJid(group.id));

    return {
      ok: true,
      cached: payload?.cached === true,
      retryAfterSec,
      groups,
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? "Pengambilan daftar grup WhatsApp timeout (> 15 detik)."
        : sanitizeGatewayErrorMessage(error, "Koneksi ke WhatsApp Gateway gagal."),
    };
  }
}

export async function fetchWhatsAppGroupParticipants(
  groupId: string,
): Promise<FetchWhatsAppGroupParticipantsResult> {
  const cleanGroupId = groupId.trim();
  if (!isWhatsAppGroupJid(cleanGroupId)) {
    return {
      ok: false,
      status: 400,
      error: "ID grup WhatsApp tidak valid (harus berakhiran @g.us).",
    };
  }

  const config = getWhatsAppConfig();
  if (!config) {
    return {
      ok: false,
      status: 503,
      error: "WhatsApp Gateway belum dikonfigurasi di server (WA_GATEWAY_URL / WA_API_KEY).",
    };
  }

  try {
    const response = await fetch(
      `${config.baseUrl}/groups/${encodeURIComponent(cleanGroupId)}/participants`,
      {
        method: "GET",
        headers: {
          "x-api-key": config.apiKey,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );

    let payload: {
      ok?: unknown;
      groupId?: unknown;
      subject?: unknown;
      participants?: unknown;
      error?: unknown;
      message?: unknown;
    } | null = null;

    try {
      payload = (await response.json()) as {
        ok?: unknown;
        groupId?: unknown;
        subject?: unknown;
        participants?: unknown;
        error?: unknown;
        message?: unknown;
      };
    } catch {
      payload = null;
    }

    if (!response.ok || payload?.ok === false) {
      const serverErr =
        (typeof payload?.error === "string" && payload.error) ||
        (typeof payload?.message === "string" && payload.message) ||
        `Gateway mengembalikan status HTTP ${response.status}.`;
      return {
        ok: false,
        status: response.status || 502,
        error: sanitizeGatewayErrorMessage(serverErr, "Gagal memuat daftar anggota grup WhatsApp."),
      };
    }

    const rawParticipants = Array.isArray(payload?.participants) ? payload.participants : [];
    const participants: WhatsAppGroupParticipant[] = rawParticipants
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        id: typeof item.id === "string" ? item.id.trim() : "",
        phone: typeof item.phone === "string" && item.phone.trim() ? item.phone.trim() : null,
        lid: typeof item.lid === "string" && item.lid.trim() ? item.lid.trim() : null,
        name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : null,
        admin: typeof item.admin === "string" && item.admin.trim() ? item.admin.trim() : null,
        isBot: item.isBot === true,
      }))
      .filter((participant) => participant.id.length > 0);

    return {
      ok: true,
      groupId: typeof payload?.groupId === "string" ? payload.groupId : cleanGroupId,
      ...(typeof payload?.subject === "string" && payload.subject.trim()
        ? { subject: payload.subject.trim() }
        : {}),
      participants,
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? "Pengambilan daftar anggota grup timeout (> 15 detik)."
        : sanitizeGatewayErrorMessage(error, "Koneksi ke WhatsApp Gateway gagal."),
    };
  }
}

export async function sendWhatsAppMessage(params: WhatsAppSendParams): Promise<WhatsAppSendResult>;
export async function sendWhatsAppMessage(
  to: string,
  message: string,
  options?: WhatsAppSendOptions,
): Promise<WhatsAppSendResult>;
export async function sendWhatsAppMessage(
  toOrParams: string | WhatsAppSendParams,
  messageArg?: string,
  optionsArg?: WhatsAppSendOptions,
): Promise<WhatsAppSendResult> {
  const to = typeof toOrParams === "string" ? toOrParams : toOrParams.to;
  const message = typeof toOrParams === "string" ? (messageArg ?? "") : toOrParams.message;
  const options: WhatsAppSendOptions =
    typeof toOrParams === "string" ? (optionsArg ?? {}) : toOrParams;

  const trimmedTarget = to.trim();
  const isGroup = isWhatsAppGroupJid(trimmedTarget);
  const targetRecipient = isGroup ? trimmedTarget : normalizeIndonesianPhone(trimmedTarget);

  if (!isGroup && !isValidIndonesianPhone(targetRecipient)) {
    return {
      ok: false,
      to: targetRecipient || to,
      error: "Format nomor WhatsApp tidak valid. Gunakan awalan 08xxx atau 628xxx (10-15 digit).",
    };
  }

  const trimmedMessage = message.trim();
  if (!trimmedMessage) {
    return {
      ok: false,
      to: targetRecipient,
      error: "Isi pesan WhatsApp tidak boleh kosong.",
    };
  }

  const config = getWhatsAppConfig();
  if (!config) {
    return {
      ok: false,
      to: targetRecipient,
      error: "WhatsApp Gateway belum dikonfigurasi di server (WA_GATEWAY_URL / WA_API_KEY).",
    };
  }

  const cleanMentions =
    isGroup && Array.isArray(options.mentions)
      ? Array.from(
          new Set(
            options.mentions
              .map((jid) => jid.trim())
              .filter((jid) => jid.length > 0),
          ),
        )
      : undefined;

  const requestBody: {
    to: string;
    message: string;
    mentionAll?: boolean;
    mentions?: string[];
  } = {
    to: targetRecipient,
    message: trimmedMessage,
  };

  if (isGroup && options.mentionAll === true) {
    requestBody.mentionAll = true;
  } else if (isGroup && cleanMentions && cleanMentions.length > 0) {
    requestBody.mentions = cleanMentions;
  }

  try {
    const response = await fetch(`${config.baseUrl}/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(12000),
    });

    let bodyData: {
      ok?: unknown;
      messageId?: unknown;
      id?: unknown;
      mentionedCount?: unknown;
      paused?: unknown;
      outboundEnabled?: unknown;
      code?: unknown;
      error?: unknown;
      message?: unknown;
    } | null = null;
    try {
      bodyData = (await response.json()) as {
        ok?: unknown;
        messageId?: unknown;
        id?: unknown;
        mentionedCount?: unknown;
        paused?: unknown;
        outboundEnabled?: unknown;
        code?: unknown;
        error?: unknown;
        message?: unknown;
      };
    } catch {
      bodyData = null;
    }

    if (!response.ok || bodyData?.ok === false) {
      const serverErr =
        (typeof bodyData?.error === "string" && bodyData.error) ||
        (typeof bodyData?.message === "string" && bodyData.message) ||
        `Gateway mengembalikan status HTTP ${response.status}.`;
      const serverCode = typeof bodyData?.code === "string" ? bodyData.code.toLowerCase() : "";
      const isPausedRejection =
        bodyData?.paused === true ||
        bodyData?.outboundEnabled === false ||
        serverCode.includes("paused") ||
        serverCode.includes("outbound_disabled") ||
        /\/bot\s*off|paused|dijeda|outbound\s*(is\s*)?disabled/i.test(serverErr);
      return {
        ok: false,
        to: targetRecipient,
        ...(isPausedRejection ? { paused: true } : {}),
        error: sanitizeGatewayErrorMessage(serverErr, "Gagal mengirim pesan melalui WhatsApp Gateway."),
      };
    }

    const messageId =
      typeof bodyData?.messageId === "string"
        ? bodyData.messageId
        : typeof bodyData?.id === "string"
          ? bodyData.id
          : undefined;

    const mentionedCount =
      typeof bodyData?.mentionedCount === "number" && Number.isFinite(bodyData.mentionedCount)
        ? Math.max(0, Math.floor(bodyData.mentionedCount))
        : undefined;

    return {
      ok: true,
      to: targetRecipient,
      ...(messageId ? { messageId } : {}),
      ...(mentionedCount !== undefined ? { mentionedCount } : {}),
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      to: targetRecipient,
      error: isTimeout
        ? "Pengiriman WhatsApp timeout (> 12 detik)."
        : sanitizeGatewayErrorMessage(error, "Koneksi ke WhatsApp Gateway gagal."),
    };
  }
}

export async function sendWhatsAppImage(params: {
  to: string;
  image: Blob;
  filename: string;
  caption?: string;
}): Promise<WhatsAppSendResult & { unavailable?: boolean }> {
  const config = getWhatsAppConfig();
  if (!config) {
    return {
      ok: false,
      to: params.to,
      unavailable: true,
      error: "WhatsApp bot belum dikonfigurasi di server.",
    };
  }

  const normalizedTo = normalizeIndonesianPhone(params.to);
  if (!isValidIndonesianPhone(normalizedTo)) {
    return {
      ok: false,
      to: params.to,
      error: "Nomor WhatsApp penerima tidak valid.",
    };
  }

  const formData = new FormData();
  formData.append("to", normalizedTo);
  if (params.caption?.trim()) {
    formData.append("caption", params.caption.trim().slice(0, 1000));
  }
  formData.append("image", params.image, params.filename);

  try {
    const response = await fetch(`${config.baseUrl}/send-image`, {
      method: "POST",
      headers: {
        "x-api-key": config.apiKey,
      },
      body: formData,
      signal: AbortSignal.timeout(20_000),
    });

    const bodyData = (await response.json().catch(() => null)) as {
      ok?: unknown;
      messageId?: unknown;
      id?: unknown;
      error?: unknown;
      message?: unknown;
    } | null;

    if (!response.ok || bodyData?.ok === false) {
      const serverErr =
        (typeof bodyData?.error === "string" && bodyData.error) ||
        (typeof bodyData?.message === "string" && bodyData.message) ||
        `Gateway HTTP ${response.status}`;
      return {
        ok: false,
        to: normalizedTo,
        unavailable: response.status >= 500 || response.status === 404,
        error: sanitizeGatewayErrorMessage(serverErr, "Gagal mengirim gambar ke WhatsApp."),
      };
    }

    const messageId =
      typeof bodyData?.messageId === "string"
        ? bodyData.messageId
        : typeof bodyData?.id === "string"
          ? bodyData.id
          : undefined;

    return {
      ok: true,
      to: normalizedTo,
      ...(messageId ? { messageId } : {}),
    };
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return {
      ok: false,
      to: normalizedTo,
      unavailable: true,
      error: isTimeout
        ? "Koneksi ke WhatsApp bot timeout."
        : sanitizeGatewayErrorMessage(error, "Koneksi ke WhatsApp bot gagal."),
    };
  }
}
