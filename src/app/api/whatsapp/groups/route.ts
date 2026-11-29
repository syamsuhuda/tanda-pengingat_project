import {
  handleRouteError,
  jsonError,
  jsonOk,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import { fetchWhatsAppGroups } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const url = new URL(request.url);
    const refreshParam = url.searchParams.get("refresh");
    const refresh = refreshParam === "1" || refreshParam === "true";

    const result = await fetchWhatsAppGroups({ refresh });
    if (!result.ok) {
      return withNoStore(
        jsonError(
          result.error,
          "WHATSAPP_GROUPS_FAILED",
          result.status,
          result.retryAfterSec ? { retryAfterSec: result.retryAfterSec } : undefined,
        ),
      );
    }

    return withNoStore(
      jsonOk("Daftar grup WhatsApp berhasil dimuat.", {
        cached: result.cached,
        retryAfterSec: result.retryAfterSec,
        groups: result.groups,
      }),
    );
  } catch (error) {
    return withNoStore(handleRouteError(error, "Gagal memuat daftar grup WhatsApp."));
  }
}
