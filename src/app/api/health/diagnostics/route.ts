import {
  handleRouteError,
  jsonOk,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import { evaluateBotHealth } from "@/lib/bot-health";
import { verifySmtpConnection } from "@/lib/mailer";
import { getRedis } from "@/lib/redis";
import { getDashboardSnapshotViaPipeline } from "@/lib/store";
import { getTodayWibDate, resolveDateOffStatus } from "@/lib/timezone";
import { getWhatsAppGatewayHealth, type WhatsAppGatewayHealth } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return withNoStore(authFailure);
    }

    const todayWib = getTodayWibDate();
    const redis = getRedis();

    const redisPingPromise = (async (): Promise<{ ok: boolean; latencyMs: number | null }> => {
      try {
        const start = Date.now();
        await redis.ping();
        return { ok: true, latencyMs: Date.now() - start };
      } catch {
        return { ok: false, latencyMs: null };
      }
    })();

    const [redisSettled, snapshotSettled, smtpSettled, waSettled] = await Promise.allSettled([
      redisPingPromise,
      getDashboardSnapshotViaPipeline(todayWib),
      verifySmtpConnection(6500),
      getWhatsAppGatewayHealth(),
    ]);

    const redisStatus =
      redisSettled.status === "fulfilled" ? redisSettled.value : { ok: false, latencyMs: null };
    const snapshot = snapshotSettled.status === "fulfilled" ? snapshotSettled.value : null;
    const smtpStatus =
      smtpSettled.status === "fulfilled"
        ? smtpSettled.value
        : { ok: false, latencyMs: 0, error: "Pemeriksaan Gmail SMTP gagal." };
    const whatsappStatus: WhatsAppGatewayHealth =
      waSettled.status === "fulfilled"
        ? waSettled.value
        : {
            configured: true,
            ok: false,
            paused: false,
            outboundEnabled: true,
            healthState: "error",
            status: "error",
            label: "Terputus",
            detail: "Gateway tidak merespons",
            uptimeSec: null,
            connectedAt: null,
            memoryMb: null,
            lastError: "Diagnostics timeout",
          };

    const smtpDetail = smtpStatus.ok
      ? `Gmail · ${smtpStatus.latencyMs} ms`
      : smtpStatus.error ?? "Koneksi SMTP gagal";
    const redisDetail = redisStatus.ok
      ? redisStatus.latencyMs !== null
        ? `${redisStatus.latencyMs} ms`
        : "Terhubung"
      : "Koneksi Redis gagal";

    if (!snapshot) {
      return withNoStore(
        jsonOk("Diagnosa parsial: koneksi penyimpanan bermasalah.", {
          whatsapp: whatsappStatus,
          smtp: {
            ok: smtpStatus.ok,
            latencyMs: smtpStatus.latencyMs,
            detail: smtpDetail,
          },
          redis: {
            ok: redisStatus.ok,
            latencyMs: redisStatus.latencyMs,
            detail: redisDetail,
          },
        }),
      );
    }

    const todayOffStatus = resolveDateOffStatus({
      dateWib: todayWib,
      weeklyOffDays: snapshot.weeklyOffDays,
      offDayEntries: snapshot.upcomingOffDays,
      activeOverrideDates: snapshot.activeOverrideDates,
    });
    const alarmText =
      snapshot.icsConfig.alarmBeforeMinutes === 0
        ? "alarm saat mulai"
        : `alarm -${snapshot.icsConfig.alarmBeforeMinutes}m`;

    const botHealth = evaluateBotHealth({
      redisOk: redisStatus.ok,
      redisLatencyMs: redisStatus.latencyMs,
      recipientEmail: snapshot.recipient.email,
      paused: snapshot.pauseConfig.paused,
      pauseNote: snapshot.pauseConfig.note,
      isTodayOff: todayOffStatus.isOff,
      offDayNote: todayOffStatus.reasonLabel ?? todayOffStatus.note,
      schedule: snapshot.schedule,
      cronHealth: snapshot.cronHealth,
      lastError: snapshot.healthLastError,
      icsSummaryText: `.ics +${snapshot.icsConfig.startOffsetMinutes}m (${alarmText})`,
    });

    return withNoStore(
      jsonOk("Diagnosa kesehatan sistem selesai.", {
        botHealth,
        cronHealth: snapshot.cronHealth,
        whatsapp: whatsappStatus,
        smtp: {
          ok: smtpStatus.ok,
          latencyMs: smtpStatus.latencyMs,
          detail: smtpDetail,
        },
        redis: {
          ok: redisStatus.ok,
          latencyMs: redisStatus.latencyMs,
          detail: redisDetail,
        },
      }),
    );
  } catch (error) {
    return withNoStore(handleRouteError(error, "Gagal menjalankan diagnosa kesehatan sistem."));
  }
}
