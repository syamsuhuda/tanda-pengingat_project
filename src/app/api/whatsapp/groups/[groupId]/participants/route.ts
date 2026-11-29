import {
  handleRouteError,
  jsonError,
  jsonOk,
  requireAuthenticatedSession,
  withNoStore,
} from "@/lib/api-helpers";
import { listFriendContacts } from "@/lib/store";
import {
  fetchWhatsAppGroupParticipants,
  isWhatsAppGroupJid,
  normalizeIndonesianPhone,
} from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export type ParticipantDisplaySource = "dashboard" | "whatsapp" | "phone" | "lid";

function formatDisplayPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.startsWith("62") && digits.length >= 10) {
    const local = digits.slice(2);
    const part1 = local.slice(0, 3);
    const part2 = local.slice(3, 7);
    const part3 = local.slice(7);
    return `+62 ${[part1, part2, part3].filter(Boolean).join("-")}`;
  }
  return digits ? `+${digits}` : rawPhone;
}

function formatLidFallback(lidOrId: string): string {
  const clean = lidOrId.split("@")[0]?.replace(/\D/g, "") || lidOrId;
  const suffix = clean.length > 4 ? clean.slice(-4) : clean;
  return `Anggota · ...${suffix}`;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ groupId: string }> },
) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const { groupId } = await context.params;
    const decodedGroupId = decodeURIComponent(groupId ?? "").trim();

    if (!isWhatsAppGroupJid(decodedGroupId)) {
      return withNoStore(
        jsonError(
          "ID grup WhatsApp tidak valid (harus berakhiran @g.us).",
          "INVALID_GROUP_ID",
          400,
        ),
      );
    }

    const [participantsResult, contacts] = await Promise.all([
      fetchWhatsAppGroupParticipants(decodedGroupId),
      listFriendContacts(),
    ]);

    if (!participantsResult.ok) {
      return withNoStore(
        jsonError(
          participantsResult.error,
          "WHATSAPP_PARTICIPANTS_FAILED",
          participantsResult.status,
        ),
      );
    }

    const contactNameByPhone = new Map<string, string>();
    for (const contact of contacts) {
      if (!contact.whatsapp) continue;
      const normalized = normalizeIndonesianPhone(contact.whatsapp);
      if (normalized && !contactNameByPhone.has(normalized)) {
        contactNameByPhone.set(normalized, contact.name.trim());
      }
    }

    const enrichedParticipants = participantsResult.participants.map((participant) => {
      const normalizedPhone = participant.phone
        ? normalizeIndonesianPhone(participant.phone)
        : "";
      const dashboardName = normalizedPhone
        ? contactNameByPhone.get(normalizedPhone)
        : undefined;

      let displayName: string;
      let source: ParticipantDisplaySource;

      if (dashboardName) {
        displayName = dashboardName;
        source = "dashboard";
      } else if (participant.name) {
        displayName = participant.name;
        source = "whatsapp";
      } else if (participant.phone) {
        displayName = formatDisplayPhone(participant.phone);
        source = "phone";
      } else {
        displayName = formatLidFallback(participant.lid ?? participant.id);
        source = "lid";
      }

      return {
        ...participant,
        displayName,
        source,
      };
    });

    return withNoStore(
      jsonOk("Daftar anggota grup WhatsApp berhasil dimuat.", {
        groupId: participantsResult.groupId,
        ...(participantsResult.subject ? { subject: participantsResult.subject } : {}),
        participants: enrichedParticipants,
      }),
    );
  } catch (error) {
    return withNoStore(handleRouteError(error, "Gagal memuat daftar anggota grup WhatsApp."));
  }
}
