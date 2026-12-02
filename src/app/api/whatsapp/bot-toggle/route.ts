import { NextResponse } from "next/server";
import { z } from "zod";
import { handleRouteError, jsonError, parseJsonBody, withNoStore } from "@/lib/api-helpers";
import { getScheduleAccessState } from "@/lib/security";
import { setPartnerBotEnabled } from "@/lib/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const botToggleSchema = z.object({
  enabled: z.boolean(),
});

export async function POST(request: Request) {
  try {
    const access = await getScheduleAccessState();
    if (!access.hasAccess) {
      return jsonError(
        "Akses tidak diizinkan. Silakan buka lewat tautan jadwal atau masuk ke dashboard.",
        "UNAUTHORIZED",
        401,
      );
    }

    const parsed = await parseJsonBody(request, botToggleSchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const actor = access.role === "admin" ? "web_admin" : "web_jadwal";
    const partnerBotEnabled = await setPartnerBotEnabled(parsed.data.enabled, actor);

    return withNoStore(
      NextResponse.json(
        {
          ok: true,
          partnerBotEnabled,
        },
        { status: 200 },
      ),
    );
  } catch (error) {
    return handleRouteError(error, "Gagal mengubah status auto-reply bot.");
  }
}
