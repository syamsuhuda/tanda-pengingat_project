import { NextResponse } from "next/server";
import {
  handleRouteError,
  requireAuthenticatedSession,
} from "@/lib/api-helpers";
import { evaluateBotHealth } from "@/lib/bot-health";
import {
  getDashboardSnapshotViaPipeline,
  getDashboardVersion,
} from "@/lib/store";
import {
  findNextActiveDayWib,
  formatHmTimeWibLabel,
  formatWibDateIndonesian,
  getCurrentWibMinutes,
  getNowWibIso,
  getNowWibTimeLabel,
  getTodayWibDate,
  isStageMissedWib,
  resolveDateOffStatus,
  shiftYmdDate,
} from "@/lib/timezone";
import type {
  ApiResponse,
  AttendanceStage,
  DashboardStatusData,
  DashboardStatusResponseData,
  DashboardUnchangedData,
  TimelineStageItem,
  TimelineStageStatus,
  TodayOffDayStatus,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
} as const;

const STAGE_LABELS: Record<AttendanceStage, string> = {
  morning: "Pengingat Pagi + Kalender",
  afternoon: "Pengecekan Sore",
  urgent: "Peringatan Urgent + Eskalasi",
};

const STAGE_ORDER: AttendanceStage[] = ["morning", "afternoon", "urgent"];

export async function GET(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const searchParams = new URL(request.url).searchParams;
    const sinceVersion = searchParams.get("sinceVersion")?.trim() ?? "";
    const clientDate = searchParams.get("clientDate")?.trim() ?? "";

    const now = new Date();
    const todayWib = getTodayWibDate(now);
    const serverTimeWib = getNowWibIso(now);

    if (sinceVersion && clientDate === todayWib) {
      const currentVersion = await getDashboardVersion();
      if (currentVersion === sinceVersion) {
        const unchangedData: DashboardUnchangedData = {
          unchanged: true,
          version: currentVersion,
          serverTimeWib,
          todayWib,
        };
        const payload: ApiResponse<DashboardStatusResponseData> = {
          ok: true,
          message: "Belum ada perubahan.",
          data: unchangedData,
        };
        return NextResponse.json(payload, { status: 200, headers: NO_CACHE_HEADERS });
      }
    }

    const tomorrowWib = shiftYmdDate(todayWib, 1);
    const snapshot = await getDashboardSnapshotViaPipeline(todayWib);

    const todayOffDay: TodayOffDayStatus = resolveDateOffStatus({
      dateWib: todayWib,
      weeklyOffDays: snapshot.weeklyOffDays,
      offDayEntries: snapshot.upcomingOffDays,
      activeOverrideDates: snapshot.activeOverrideDates,
    });

    const tomorrowOffDay: TodayOffDayStatus = resolveDateOffStatus({
      dateWib: tomorrowWib,
      weeklyOffDays: snapshot.weeklyOffDays,
      offDayEntries: snapshot.upcomingOffDays,
      activeOverrideDates: snapshot.activeOverrideDates,
    });

    const firstActiveStageTime =
      (snapshot.schedule.morning.enabled && snapshot.schedule.morning.time) ||
      (snapshot.schedule.afternoon.enabled && snapshot.schedule.afternoon.time) ||
      (snapshot.schedule.urgent.enabled && snapshot.schedule.urgent.time) ||
      null;

    const nextActiveInfo = findNextActiveDayWib({
      fromDateWib: todayWib,
      weeklyOffDays: snapshot.weeklyOffDays,
      offDayEntries: snapshot.upcomingOffDays,
      activeOverrideDates: snapshot.activeOverrideDates,
      firstActiveStageTime,
    });

    const nowMinutesWib = getCurrentWibMinutes(now);

    const timeline: TimelineStageItem[] = STAGE_ORDER.map((stage) => {
      const stageCfg = snapshot.schedule[stage];
      const sentAt = snapshot.sentMap[stage];
      let status: TimelineStageStatus = "waiting";

      if (sentAt) {
        status = "sent";
      } else if (!stageCfg.enabled) {
        status = "disabled";
      } else if (snapshot.attendance) {
        status = "cancelled";
      } else if (snapshot.pauseConfig.paused) {
        status = "paused";
      } else if (todayOffDay.isOff) {
        status = "off_day";
      } else if (isStageMissedWib(nowMinutesWib, stage, snapshot.schedule)) {
        status = "missed";
      }

      return {
        stage,
        label: STAGE_LABELS[stage],
        scheduledTimeWib: formatHmTimeWibLabel(stageCfg.time),
        status,
        sentAt,
      };
    });

    const alarmText =
      snapshot.icsConfig.alarmBeforeMinutes === 0
        ? "alarm saat mulai"
        : `alarm -${snapshot.icsConfig.alarmBeforeMinutes}m`;

    const botHealth = evaluateBotHealth({
      redisOk: true,
      recipientEmail: snapshot.recipient.email,
      paused: snapshot.pauseConfig.paused,
      pauseNote: snapshot.pauseConfig.note,
      isTodayOff: todayOffDay.isOff,
      offDayNote: todayOffDay.reasonLabel ?? todayOffDay.note,
      schedule: snapshot.schedule,
      cronHealth: snapshot.cronHealth,
      lastError: snapshot.healthLastError,
      icsSummaryText: `.ics +${snapshot.icsConfig.startOffsetMinutes}m (${alarmText})`,
      now,
    });

    const data: DashboardStatusData = {
      unchanged: false,
      version: snapshot.version,
      serverTimeWib,
      todayWib,
      tomorrowWib,
      todayFormatted: formatWibDateIndonesian(todayWib),
      nowWibIso: serverTimeWib,
      nowWibTime: getNowWibTimeLabel(now),
      partnerName: snapshot.recipient.name,
      partnerEmail: snapshot.recipient.email,
      senderName: snapshot.senderName,
      pinMigrationRecommended: snapshot.pinMigrationRecommended,
      recipient: snapshot.recipient,
      customMessage: snapshot.customMessage,
      todayOffDay,
      tomorrowOffDay,
      upcomingOffDays: snapshot.upcomingOffDays,
      weeklyOffDays: snapshot.weeklyOffDays,
      activeOverrideDates: snapshot.activeOverrideDates,
      nextActiveInfo,
      schedule: snapshot.schedule,
      icsConfig: snapshot.icsConfig,
      attendance: snapshot.attendance,
      timeline,
      pauseConfig: snapshot.pauseConfig,
      cronHealth: snapshot.cronHealth,
      botHealth,
      partnerBotEnabled: snapshot.partnerBotEnabled,
      logs: snapshot.logs,
    };

    const payload: ApiResponse<DashboardStatusResponseData> = {
      ok: true,
      message: "Status dashboard berhasil dimuat.",
      data,
    };

    return NextResponse.json(payload, { status: 200, headers: NO_CACHE_HEADERS });
  } catch (error) {
    return handleRouteError(error, "Gagal memuat status dashboard.");
  }
}
