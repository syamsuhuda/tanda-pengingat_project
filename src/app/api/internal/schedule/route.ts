import { NextResponse } from "next/server";
import { z } from "zod";
import { formatMonthIndonesian } from "@/lib/schedule-store";
import {
  buildSyncPayload,
  isValidSyncMonth,
  patchScheduleDayAtomic,
  ScheduleLockTimeoutError,
  ScheduleSyncValidationError,
  SYNC_SHIFT_CODES,
  verifySyncSecret,
  YYYY_MM_REGEX,
} from "@/lib/scheduleSync";
import { appendActivityLog } from "@/lib/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const InternalPatchScheduleSchema = z.object({
  month: z.string().trim().regex(YYYY_MM_REGEX, "Format bulan harus YYYY-MM."),
  day: z.number().int("Tanggal harus berupa bilangan bulat.").min(1).max(31),
  shift: z.enum(SYNC_SHIFT_CODES).nullable(),
  actorName: z.string().trim().max(80).optional(),
  clientMutationId: z.string().trim().max(120).optional(),
});

export async function GET(request: Request) {
  const auth = verifySyncSecret(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const url = new URL(request.url);
    const month = url.searchParams.get("month")?.trim() ?? "";
    if (!isValidSyncMonth(month)) {
      return NextResponse.json(
        { ok: false, error: "invalid_month" },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }

    const payload = await buildSyncPayload(month);
    return NextResponse.json(payload, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    if (error instanceof ScheduleSyncValidationError) {
      return NextResponse.json(
        { ok: false, error: "validation_error", message: error.message },
        { status: error.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { ok: false, error: "internal_error" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function PATCH(request: Request) {
  const auth = verifySyncSecret(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_json" },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = InternalPatchScheduleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "validation_error",
        message: parsed.error.issues[0]?.message ?? "Payload sinkronisasi tidak valid.",
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    // ANTI-LOOP: Perubahan dari laras-app TIDAK memicu webhook balik ke laras-app.
    // Respons HTTP PATCH ini langsung mengembalikan payload otoritatif untuk broadcast socket laras-app.
    const { payload } = await patchScheduleDayAtomic({
      month: parsed.data.month,
      day: parsed.data.day,
      shift: parsed.data.shift,
      source: "laras-app",
      actorName: parsed.data.actorName,
    });

    try {
      const monthLabel = formatMonthIndonesian(parsed.data.month);
      const shiftLabel = parsed.data.shift ?? "kosong";
      const actorSuffix = parsed.data.actorName ? ` oleh ${parsed.data.actorName}` : "";
      await appendActivityLog({
        type: "schedule_updated",
        summary: `Shift tgl ${parsed.data.day} ${monthLabel} diubah ke ${shiftLabel} (via laras-app${actorSuffix}).`,
        result: "success",
      });
    } catch {
      // Kegagalan log aktivitas tidak boleh menggagalkan sinkronisasi jadwal.
    }

    return NextResponse.json(
      {
        ...payload,
        ...(parsed.data.clientMutationId
          ? { clientMutationId: parsed.data.clientMutationId }
          : {}),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    if (error instanceof ScheduleSyncValidationError) {
      return NextResponse.json(
        { ok: false, error: "validation_error", message: error.message },
        { status: error.statusCode, headers: NO_STORE_HEADERS },
      );
    }
    if (error instanceof ScheduleLockTimeoutError) {
      return NextResponse.json(
        { ok: false, error: "lock_timeout" },
        { status: 503, headers: NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { ok: false, error: "internal_error" },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
