import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import { getAppBaseUrl } from "@/lib/env";
import { ScheduleProfileUpdateSchema } from "@/lib/schedule-schema";
import { getScheduleProfile, saveScheduleProfile } from "@/lib/schedule-store";
import { createScheduleAccessToken, getScheduleAccessState } from "@/lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const access = await getScheduleAccessState();
    if (!access.hasAccess) {
      return jsonError(
        "Akses tidak diizinkan. Silakan buka lewat tautan jadwal atau masuk ke dashboard.",
        "UNAUTHORIZED",
        401,
      );
    }

    const profile = await getScheduleProfile();
    const requestOrigin = new URL(request.url).origin;
    const baseUrl = getAppBaseUrl(requestOrigin);

    const accessUrl =
      access.role === "admin"
        ? `${baseUrl}/api/schedule/auth?token=${encodeURIComponent(
            createScheduleAccessToken(profile.tokenVersion),
          )}`
        : undefined;

    return withNoStore(
      jsonOk("Profil jadwal dinas berhasil dimuat.", {
        profile,
        ...(accessUrl ? { accessUrl } : {}),
      }),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal memuat profil jadwal dinas.");
  }
}

export async function PUT(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const parsed = await parseJsonBody(request, ScheduleProfileUpdateSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const profile = await saveScheduleProfile(parsed.data);
    const requestOrigin = new URL(request.url).origin;
    const baseUrl = getAppBaseUrl(requestOrigin);
    const accessUrl = `${baseUrl}/api/schedule/auth?token=${encodeURIComponent(
      createScheduleAccessToken(profile.tokenVersion),
    )}`;

    return withNoStore(
      jsonOk(
        parsed.data.rotateToken
          ? "Profil disimpan dan link akses baru berhasil dibuat."
          : "Profil jadwal dinas berhasil disimpan.",
        {
          profile,
          accessUrl,
        },
      ),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal menyimpan profil jadwal dinas.");
  }
}
