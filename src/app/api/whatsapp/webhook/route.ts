import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, parseJsonBody, withNoStore } from "@/lib/api-helpers";
import { getWhatsAppWebhookConfig } from "@/lib/env";
import { getRedis } from "@/lib/redis";
import { getActiveRecipient } from "@/lib/store";
import { resolveWhatsAppWebhookIntent, type WaSenderRole } from "@/lib/wa-intent";
import { normalizeIndonesianPhone } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const webhookPayloadSchema = z.object({
  messageId: z.string().trim().min(1),
  senderPhone: z.string().trim().min(6),
  senderRole: z.enum(["partner", "owner"]).optional(),
  replyJid: z.string().trim().optional(),
  text: z.string(),
  timestamp: z.number().optional(),
});

function verifyWebhookSecretHeader(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const bufA = Buffer.from(provided, "utf8");
  const bufB = Buffer.from(expected, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(request: Request) {
  try {
    const { webhookSecret, ownerPhone } = getWhatsAppWebhookConfig();
    if (!webhookSecret) {
      return jsonError(
        "Webhook WhatsApp belum dikonfigurasi di server.",
        "WEBHOOK_UNCONFIGURED",
        503,
      );
    }

    const providedSecret = request.headers.get("x-webhook-secret");
    if (!verifyWebhookSecretHeader(providedSecret, webhookSecret)) {
      return jsonError("Unauthorized webhook secret.", "UNAUTHORIZED", 401);
    }

    const parsed = await parseJsonBody(request, webhookPayloadSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const { messageId, senderPhone, text } = parsed.data;
    const normalizedSender = normalizeIndonesianPhone(senderPhone);
    if (!normalizedSender) {
      return withNoStore(
        NextResponse.json({ ok: true, ignored: true, replyText: null }, { status: 200 }),
      );
    }

    // Zero-Trust: tentukan peran otoritatif di server dari Redis & env (abaikan senderRole payload).
    const recipient = await getActiveRecipient();
    const activePartnerPhone = recipient.whatsapp
      ? normalizeIndonesianPhone(recipient.whatsapp)
      : "";

    let authoritativeRole: WaSenderRole | null = null;
    if (activePartnerPhone && normalizedSender === activePartnerPhone) {
      authoritativeRole = "partner";
    } else if (ownerPhone && normalizedSender === ownerPhone) {
      authoritativeRole = "owner";
    }

    if (!authoritativeRole) {
      return withNoStore(
        NextResponse.json({ ok: true, ignored: true, replyText: null }, { status: 200 }),
      );
    }

    if (text.trim().length === 0) {
      return withNoStore(
        NextResponse.json({ ok: true, ignored: true, replyText: null }, { status: 200 }),
      );
    }

    // Idempotency atomik di Upstash Redis (TTL 5 menit)
    const redis = getRedis();
    const idempotencyKey = `wa:webhook:msg:${messageId}`;
    const lockResult = await redis.set(idempotencyKey, "1", { nx: true, ex: 300 });
    if (lockResult !== "OK") {
      return withNoStore(
        NextResponse.json({ ok: true, ignored: true, replyText: null }, { status: 200 }),
      );
    }

    const requestOrigin = new URL(request.url).origin;
    const { intent, ignored, replyText } = await resolveWhatsAppWebhookIntent({
      text,
      role: authoritativeRole,
      requestOrigin,
    });

    return withNoStore(
      NextResponse.json(
        {
          ok: true,
          ignored: Boolean(ignored),
          intent,
          replyText,
        },
        { status: 200 },
      ),
    );
  } catch (error) {
    console.error(
      "[WA Webhook] Error:",
      error instanceof Error ? error.message : "unknown",
    );
    return jsonError("Terjadi gangguan saat memproses pesan WhatsApp.", "INTERNAL_ERROR", 500);
  }
}
