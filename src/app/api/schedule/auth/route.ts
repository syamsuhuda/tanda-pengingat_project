import { NextResponse } from "next/server";
import { withNoStore } from "@/lib/api-helpers";
import { getAppBaseUrl } from "@/lib/env";
import { getScheduleProfile } from "@/lib/schedule-store";
import {
  createScheduleSessionCookieValue,
  getScheduleSessionCookieOptions,
  verifyScheduleAccessToken,
} from "@/lib/security";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim() ?? "";
  const baseUrl = getAppBaseUrl(url.origin);

  try {
    const profile = await getScheduleProfile();
    if (!token || !verifyScheduleAccessToken(token, profile.tokenVersion)) {
      return withNoStore(NextResponse.redirect(new URL("/jadwal?invalid=1", baseUrl), 302));
    }

    const cookieValue = createScheduleSessionCookieValue(profile.tokenVersion);
    const response = NextResponse.redirect(new URL("/jadwal", baseUrl), 302);
    response.cookies.set(getScheduleSessionCookieOptions().name, cookieValue, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: getScheduleSessionCookieOptions().maxAge,
    });
    return withNoStore(response);
  } catch {
    return withNoStore(NextResponse.redirect(new URL("/jadwal?invalid=1", baseUrl), 302));
  }
}
