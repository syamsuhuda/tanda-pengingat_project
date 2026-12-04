import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getRedis } from "@/lib/redis";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SERVICE_NAME = "tanda-pengingat-dashboard";
const REDIS_PING_TIMEOUT_MS = 3000;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function isAuthorizedHealthRequest(request: Request): boolean {
  const expectedToken = process.env.HEALTH_CHECK_TOKEN;
  const providedToken = request.headers.get("x-health-token");

  if (!expectedToken || !providedToken) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedToken, "utf8");
  const providedBuffer = Buffer.from(providedToken, "utf8");

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

async function pingRedisWithTimeout(): Promise<void> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    const redis = getRedis();
    await Promise.race([
      redis.ping(),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("redis_ping_timeout"));
        }, REDIS_PING_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

export async function GET(request: Request) {
  if (!isAuthorizedHealthRequest(request)) {
    return NextResponse.json(
      { ok: false, error: "unauthorized" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const startedAt = Date.now();

  try {
    await pingRedisWithTimeout();
    const latencyMs = Date.now() - startedAt;

    return NextResponse.json(
      {
        ok: true,
        service: SERVICE_NAME,
        status: "ok",
        checks: { redis: "ok" },
        latencyMs,
        checkedAt: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch {
    const latencyMs = Date.now() - startedAt;

    return NextResponse.json(
      {
        ok: false,
        service: SERVICE_NAME,
        status: "degraded",
        checks: { redis: "error" },
        error: "redis_unreachable",
        latencyMs,
        checkedAt: new Date().toISOString(),
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
