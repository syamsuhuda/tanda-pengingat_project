import assert from "node:assert/strict";
import test from "node:test";
import { notifyLarasScheduleChanged } from "../src/lib/larasWebhook";
import { DEFAULT_UNIFORM_DAY_COLORS } from "../src/lib/schedule-colors";
import { ScheduleMonthRecordSchema } from "../src/lib/schedule-schema";
import {
  buildEmptyMonthRecord,
  buildSyncPayload,
  getScheduleRevisionMeta,
  internalShiftToSyncShift,
  patchScheduleDayAtomic,
  SCHEDULE_SYNC_KEYS,
  ScheduleSyncValidationError,
  syncShiftToInternalShift,
  verifySyncSecret,
  verifySyncSecretValue,
  type ScheduleSyncRedisClient,
} from "../src/lib/scheduleSync";

class MockAsyncRedis implements ScheduleSyncRedisClient {
  private kv = new Map<string, { value: string; expiresAt: number | null }>();
  private sets = new Map<string, Set<string>>();
  private latencyMs: number;

  constructor(latencyMs = 15) {
    this.latencyMs = latencyMs;
  }

  private async delay(): Promise<void> {
    if (this.latencyMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.latencyMs));
    }
  }

  private pruneIfExpired(key: string): void {
    const entry = this.kv.get(key);
    if (entry && entry.expiresAt !== null && Date.now() >= entry.expiresAt) {
      this.kv.delete(key);
    }
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    await this.delay();
    this.pruneIfExpired(key);
    const entry = this.kv.get(key);
    return entry ? (entry.value as unknown as T) : null;
  }

  async set(
    key: string,
    value: string,
    opts?: { nx?: boolean; px?: number },
  ): Promise<string | null> {
    await this.delay();
    this.pruneIfExpired(key);
    if (opts?.nx && this.kv.has(key)) {
      return null;
    }
    const expiresAt = opts?.px ? Date.now() + opts.px : null;
    this.kv.set(key, { value, expiresAt });
    return "OK";
  }

  async incr(key: string): Promise<number> {
    await this.delay();
    this.pruneIfExpired(key);
    const current = Number(this.kv.get(key)?.value ?? "0");
    const next = current + 1;
    this.kv.set(key, { value: String(next), expiresAt: null });
    return next;
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    await this.delay();
    let set = this.sets.get(key);
    if (!set) {
      set = new Set<string>();
      this.sets.set(key, set);
    }
    let added = 0;
    for (const m of members) {
      if (!set.has(m)) {
        set.add(m);
        added += 1;
      }
    }
    return added;
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    await this.delay();
    const set = this.sets.get(key);
    if (!set) return 0;
    let removed = 0;
    for (const m of members) {
      if (set.delete(m)) removed += 1;
    }
    return removed;
  }

  async del(...keys: string[]): Promise<number> {
    await this.delay();
    let count = 0;
    for (const k of keys) {
      if (this.kv.delete(k)) count += 1;
    }
    return count;
  }

  async eval<T = unknown>(_script: string, keys: string[], args: string[]): Promise<T> {
    await this.delay();
    const lockKey = keys[0];
    const token = args[0];
    if (!lockKey) return 0 as unknown as T;
    this.pruneIfExpired(lockKey);
    if (this.kv.get(lockKey)?.value === token) {
      this.kv.delete(lockKey);
      return 1 as unknown as T;
    }
    return 0 as unknown as T;
  }
}

test("verifySyncSecret fail-closed: 503 saat env kosong, 401 saat salah/kosong/panjang beda, 200 saat cocok", () => {
  const unsetResult = verifySyncSecretValue("any-token", "");
  assert.deepEqual(unsetResult, {
    ok: false,
    status: 503,
    error: "sync_not_configured",
  });

  const missingHeader = verifySyncSecretValue(null, "super-secret-sync-token-12345");
  assert.deepEqual(missingHeader, {
    ok: false,
    status: 401,
    error: "unauthorized",
  });

  const wrongLength = verifySyncSecretValue("short", "super-secret-sync-token-12345");
  assert.deepEqual(wrongLength, {
    ok: false,
    status: 401,
    error: "unauthorized",
  });

  const wrongSameLength = verifySyncSecretValue(
    "super-secret-sync-token-99999",
    "super-secret-sync-token-12345",
  );
  assert.deepEqual(wrongSameLength, {
    ok: false,
    status: 401,
    error: "unauthorized",
  });

  const valid = verifySyncSecretValue(
    "super-secret-sync-token-12345",
    "super-secret-sync-token-12345",
  );
  assert.deepEqual(valid, { ok: true });

  const req = new Request("https://example.com/api/internal/schedule?month=2026-12", {
    headers: { "x-sync-secret": "super-secret-sync-token-12345" },
  });
  assert.deepEqual(verifySyncSecret(req, "super-secret-sync-token-12345"), { ok: true });
});

test("konversi dua arah kode shift P/S/M/L/C/null kompatibel 100% dengan skema Redis existing", () => {
  for (const code of ["P", "S", "M", "L", "C"] as const) {
    const internal = syncShiftToInternalShift(code);
    assert.equal(internal, code);
    assert.equal(internalShiftToSyncShift(internal), code);
  }

  assert.equal(syncShiftToInternalShift(null), "");
  assert.equal(internalShiftToSyncShift(""), null);
  assert.equal(internalShiftToSyncShift("Pagi"), "P");
  assert.equal(internalShiftToSyncShift("libur"), "L");
  assert.equal(internalShiftToSyncShift("T"), null);
  assert.equal(internalShiftToSyncShift("MN"), null);
});

test("patchScheduleDayAtomic bersamaan pada tgl 12 & tgl 15: zero lost updates, metadata utuh, revisi naik 2x", async () => {
  const redis = new MockAsyncRedis(20);
  const month = "2026-12";

  // Seed jadwal awal dengan warna seragam kustom, extraRole, dan shift T/MN di hari lain
  const initialRecord = buildEmptyMonthRecord(month, {
    ...DEFAULT_UNIFORM_DAY_COLORS,
    "1": "#112233",
  });
  initialRecord.days[0]!.shift = "T";
  initialRecord.days[11]!.extraRole = "PJ Shift";
  initialRecord.days[11]!.customColor = "#445566";
  initialRecord.days[14]!.note = "Catatan tanggal 15";
  await redis.set(SCHEDULE_SYNC_KEYS.month(month), JSON.stringify(initialRecord));

  // Jalankan 2 patch serentak pada tanggal berbeda
  const [res12, res15] = await Promise.all([
    patchScheduleDayAtomic(
      { month, day: 12, shift: "M", source: "laras-app", actorName: "Laras" },
      { redis, nowIso: () => "2026-12-11T10:00:00+07:00", nowMs: () => 1796958000000 },
    ),
    patchScheduleDayAtomic(
      { month, day: 15, shift: "P", source: "tanda-dashboard", actorName: "Syamsu" },
      { redis, nowIso: () => "2026-12-11T10:00:01+07:00", nowMs: () => 1796958001000 },
    ),
  ]);

  // Revisi harus naik 2 kali secara monotonik (1 dan 2)
  const revisions = [res12.payload.revision, res15.payload.revision].sort((a, b) => a - b);
  assert.deepEqual(revisions, [1, 2]);

  // Verifikasi state akhir di Redis menyimpan KEDUA perubahan utuh
  const finalPayload = await buildSyncPayload(month, redis);
  assert.equal(finalPayload.revision, 2);
  assert.equal(finalPayload.days["12"], "M");
  assert.equal(finalPayload.days["15"], "P");
  assert.deepEqual(finalPayload.summary, { P: 1, S: 0, M: 1, L: 0, C: 0 });

  // Verifikasi metadata existing (warna seragam, customColor, extraRole, shift T) tidak rusak
  const rawStored = await redis.get<string>(SCHEDULE_SYNC_KEYS.month(month));
  assert.ok(rawStored);
  const parsed = ScheduleMonthRecordSchema.parse(JSON.parse(rawStored));
  assert.equal(parsed.uniformDayColors?.["1"], "#112233");
  assert.equal(parsed.days[0]?.shift, "T");
  assert.equal(parsed.days[11]?.shift, "M");
  assert.equal(parsed.days[11]?.extraRole, "PJ Shift");
  assert.equal(parsed.days[11]?.customColor, "#445566");
  assert.equal(parsed.days[14]?.shift, "P");
  assert.equal(parsed.days[14]?.note, "Catatan tanggal 15");

  // Verifikasi clear shift (null -> "") juga bekerja dan menaikkan revisi ke 3
  const cleared = await patchScheduleDayAtomic(
    { month, day: 12, shift: null, source: "laras-app" },
    { redis },
  );
  assert.equal(cleared.payload.revision, 3);
  assert.equal(cleared.payload.days["12"], undefined);
  assert.equal(cleared.payload.days["15"], "P");
  assert.deepEqual(cleared.payload.summary, { P: 1, S: 0, M: 0, L: 0, C: 0 });

  const meta = await getScheduleRevisionMeta(month, redis);
  assert.equal(meta.revision, 3);
  assert.equal(meta.updatedBy, "laras-app");
});

test("patchScheduleDayAtomic pada bulan kosong menginisialisasi kerangka valid & menolak tanggal invalid", async () => {
  const redis = new MockAsyncRedis(0);

  // Februari 2026 hanya punya 28 hari -> day 29 wajib ditolak
  await assert.rejects(
    () =>
      patchScheduleDayAtomic(
        { month: "2026-02", day: 29, shift: "P", source: "laras-app" },
        { redis },
      ),
    ScheduleSyncValidationError,
  );

  // Bulan baru (kosong) otomatis diinisialisasi dengan 28 hari valid
  const created = await patchScheduleDayAtomic(
    { month: "2026-02", day: 14, shift: "L", source: "laras-app" },
    { redis },
  );
  assert.equal(created.record.days.length, 28);
  assert.equal(created.payload.days["14"], "L");
  assert.equal(created.payload.revision, 1);
  assert.ok(ScheduleMonthRecordSchema.safeParse(created.record).success);
});

test("anti-loop webhook: source 'laras-app' tidak memicu webhook balik; 'tanda-dashboard' mengirim & retry 1x pada 5xx", async () => {
  let fetchCallCount = 0;
  const mockFetchNoop: typeof fetch = async () => {
    fetchCallCount += 1;
    return new Response(null, { status: 200 });
  };

  const skipped = await notifyLarasScheduleChanged(
    {
      month: "2026-12",
      revision: 4,
      updatedAtMs: Date.now(),
      source: "laras-app",
      days: { "12": "M" },
      summary: { P: 0, S: 0, M: 1, L: 0, C: 0 },
    },
    {
      webhookUrl: "https://laras.example.com/api/webhook/schedule",
      syncSecret: "test-secret-1234567890",
      fetchImpl: mockFetchNoop,
    },
  );
  assert.equal(skipped.sent, false);
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, "anti_loop");
  assert.equal(fetchCallCount, 0);

  // Uji retry 1x pada 502 lalu sukses 200 untuk source 'tanda-dashboard'
  let attempts = 0;
  let receivedSecret: string | null = null;
  const mockFetchRetry: typeof fetch = async (_url, init) => {
    attempts += 1;
    receivedSecret = new Headers(init?.headers).get("x-sync-secret");
    if (attempts === 1) {
      return new Response("bad gateway", { status: 502 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const sent = await notifyLarasScheduleChanged(
    {
      month: "2026-12",
      revision: 5,
      updatedAtMs: Date.now(),
      source: "tanda-dashboard",
      days: { "12": "M", "15": "P" },
      summary: { P: 1, S: 0, M: 1, L: 0, C: 0 },
    },
    {
      webhookUrl: "https://laras.example.com/api/webhook/schedule",
      syncSecret: "test-secret-1234567890",
      fetchImpl: mockFetchRetry,
      retryDelayMs: 10,
    },
  );
  assert.equal(sent.sent, true);
  assert.equal(sent.attempts, 2);
  assert.equal(sent.status, 200);
  assert.equal(receivedSecret, "test-secret-1234567890");
});
