import {
  handleRouteError,
  jsonError,
  jsonOk,
  parseJsonBody,
  requireAuthenticatedSession,
} from "@/lib/api-helpers";
import {
  DEFAULT_CATEGORY_BY_MODE,
  normalizeItineraryMode,
} from "@/lib/itinerary-copy";
import { sendItineraryInvitation } from "@/lib/mailer";
import {
  appendActivityLog,
  getActiveRecipient,
  getActiveSenderName,
  listFriendContacts,
  touchDashboardVersion,
} from "@/lib/store";
import type { RecipientAddress } from "@/lib/types";
import { sendItinerarySchema } from "@/lib/validators";
import { sendWhatsAppMessage } from "@/lib/whatsapp";
import {
  buildItineraryWhatsApp,
  resolveWhatsAppItineraryIntro,
} from "@/lib/whatsapp-templates";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_RECIPIENTS = 30;
const MAX_WA_GROUPS = 5;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getAntiBanDelayMs(): number {
  return 2500 + Math.floor(Math.random() * 1501);
}

export async function POST(request: Request) {
  try {
    const authFailure = await requireAuthenticatedSession();
    if (authFailure) {
      return authFailure;
    }

    const parsed = await parseJsonBody(request, sendItinerarySchema);
    if (!parsed.success) {
      return parsed.response;
    }

    const {
      mode: rawMode,
      contactIds,
      manualEmails,
      manualWhatsApps,
      whatsappGroups: rawWhatsappGroups,
      channel: requestedChannel,
      senderName: customSenderName,
      categoryLabel: customCategoryLabel,
      messageTone,
      customIntroMessage,
      subject,
      alarmMinutes,
      icsMode,
      sessions,
    } = parsed.data;

    const mode = normalizeItineraryMode(rawMode);
    let resolvedSenderName: string;
    if (mode === "date") {
      resolvedSenderName = customSenderName ?? (await getActiveSenderName());
    } else {
      const explicitSender = customSenderName?.trim() ?? "";
      if (!explicitSender) {
        return jsonError(
          "Nama pengirim wajib diisi untuk mode Acara & Kegiatan.",
          "SENDER_NAME_REQUIRED",
          400,
        );
      }
      resolvedSenderName = explicitSender;
    }
    const resolvedCategoryLabel = customCategoryLabel ?? DEFAULT_CATEGORY_BY_MODE[mode];

    let recipients: RecipientAddress[] = [];
    const whatsappTargets: Array<{ name?: string; phone: string }> = [];
    const whatsappGroupTargets: Array<{
      id: string;
      name: string;
      mentionMode: "none" | "all" | "selected";
      mentionJids: string[];
    }> = [];
    let dateRecipientName: string | undefined;

    if (mode === "date") {
      // Pada mode Date Itinerary, server selalu mengambil penerima aktif terbaru dari Redis/env.
      const activeRecipient = await getActiveRecipient();
      recipients = [{ name: activeRecipient.name, email: activeRecipient.email }];
      dateRecipientName = activeRecipient.name;
      if (activeRecipient.whatsapp) {
        whatsappTargets.push({ name: activeRecipient.name, phone: activeRecipient.whatsapp });
      }
    } else {
      const allContacts = await listFriendContacts();
      const contactById = new Map(allContacts.map((c) => [c.id, c]));
      const deduped = new Map<string, RecipientAddress>();
      const dedupedWa = new Map<string, { name?: string; phone: string }>();

      for (const id of contactIds) {
        const contact = contactById.get(id);
        if (contact) {
          deduped.set(contact.email.toLowerCase(), {
            name: contact.name,
            email: contact.email,
          });
          if (contact.whatsapp) {
            dedupedWa.set(contact.whatsapp, { name: contact.name, phone: contact.whatsapp });
          }
        }
      }

      for (const email of manualEmails) {
        const normalized = email.trim().toLowerCase();
        if (!deduped.has(normalized)) {
          deduped.set(normalized, { email: normalized });
        }
      }

      for (const phone of manualWhatsApps) {
        if (!dedupedWa.has(phone)) {
          dedupedWa.set(phone, { phone });
        }
      }

      const dedupedGroups = new Map<
        string,
        {
          id: string;
          name: string;
          mentionMode: "none" | "all" | "selected";
          mentionJids: string[];
        }
      >();

      for (const grp of rawWhatsappGroups) {
        const cleanId = grp.id.trim();
        if (!cleanId.endsWith("@g.us")) {
          return jsonError(
            "Salah satu ID grup WhatsApp tidak valid (harus berakhiran @g.us).",
            "INVALID_GROUP_ID",
            400,
          );
        }
        if (dedupedGroups.has(cleanId)) continue;

        const cleanJids = Array.from(
          new Set(grp.mentionJids.map((jid) => jid.trim()).filter((jid) => jid.length > 0)),
        );
        const resolvedMentionMode =
          grp.mentionMode === "selected" && cleanJids.length === 0
            ? "none"
            : grp.mentionMode;

        dedupedGroups.set(cleanId, {
          id: cleanId,
          name: grp.name?.trim() || cleanId,
          mentionMode: resolvedMentionMode,
          mentionJids: resolvedMentionMode === "selected" ? cleanJids : [],
        });
      }

      if (dedupedGroups.size > MAX_WA_GROUPS) {
        return jsonError(
          `Maksimal ${MAX_WA_GROUPS} grup WhatsApp per sekali kirim demi keamanan akun.`,
          "MAX_GROUPS_EXCEEDED",
          400,
        );
      }

      recipients = Array.from(deduped.values());
      whatsappTargets.push(...dedupedWa.values());
      whatsappGroupTargets.push(...dedupedGroups.values());

      const needsEmail = requestedChannel === "email" || requestedChannel === "both";
      const needsWa = requestedChannel === "whatsapp" || requestedChannel === "both";
      const totalWaTargets = whatsappTargets.length + whatsappGroupTargets.length;

      if (needsEmail && recipients.length === 0 && !needsWa) {
        return jsonError(
          "Pilih minimal satu kontak tersimpan atau masukkan alamat email penerima.",
          "NO_RECIPIENTS",
          400,
        );
      }

      if (needsWa && totalWaTargets === 0 && !needsEmail) {
        return jsonError(
          "Pilih minimal satu grup WhatsApp, kontak ber-WA, atau masukkan nomor WhatsApp manual.",
          "NO_WHATSAPP_RECIPIENTS",
          400,
        );
      }

      if (recipients.length === 0 && totalWaTargets === 0) {
        return jsonError(
          "Pilih minimal satu penerima Email atau Grup/Nomor WhatsApp.",
          "NO_RECIPIENTS",
          400,
        );
      }

      if (recipients.length > MAX_RECIPIENTS || whatsappTargets.length > MAX_RECIPIENTS) {
        return jsonError(
          `Maksimal ${MAX_RECIPIENTS} penerima unik dalam satu pengiriman.`,
          "MAX_RECIPIENTS_EXCEEDED",
          400,
        );
      }
    }

    const totalWaTargets = whatsappTargets.length + whatsappGroupTargets.length;
    const sendEmail =
      (requestedChannel === "email" || requestedChannel === "both") && recipients.length > 0;
    const sendWa =
      (requestedChannel === "whatsapp" || requestedChannel === "both") && totalWaTargets > 0;

    if (requestedChannel === "whatsapp" && totalWaTargets === 0) {
      return jsonError(
        mode === "date"
          ? "Nomor WhatsApp pasangan belum diisi di Pengaturan Bot."
          : "Tidak ada grup atau nomor WhatsApp tujuan yang valid.",
        "NO_WHATSAPP_RECIPIENTS",
        400,
      );
    }

    const emailPromise = sendEmail
      ? sendItineraryInvitation({
          mode,
          recipients,
          senderName: resolvedSenderName,
          recipientName: dateRecipientName,
          categoryLabel: resolvedCategoryLabel,
          messageTone,
          customIntroMessage,
          subject,
          sessions,
          alarmMinutes,
          icsMode,
        })
      : Promise.resolve(null);

    type WaGroupDispatchResult = {
      id: string;
      name: string;
      ok: boolean;
      messageId?: string;
      error?: string;
      mentionMode: "none" | "all" | "selected";
      mentionedCount: number;
    };

    const runSequentialWa = async () => {
      const personalResults = [];
      const groupResults: WaGroupDispatchResult[] = [];
      let sentStep = 0;

      for (const target of whatsappTargets) {
        if (sentStep > 0) {
          await sleep(getAntiBanDelayMs());
        }
        sentStep += 1;

        const targetRecipientName = target.name ?? dateRecipientName;
        const waIntro = resolveWhatsAppItineraryIntro({
          mode,
          tone: messageTone,
          senderName: resolvedSenderName,
          recipientName: targetRecipientName,
          categoryLabel: resolvedCategoryLabel,
          sessionCount: sessions.length,
          customIntroMessage,
        });

        const res = await sendWhatsAppMessage(
          target.phone,
          buildItineraryWhatsApp({
            mode,
            subject,
            senderName: resolvedSenderName,
            recipientName: targetRecipientName,
            categoryLabel: resolvedCategoryLabel,
            customIntroMessage: waIntro,
            sessions,
          }),
        );
        personalResults.push(res);
      }

      for (const group of whatsappGroupTargets) {
        if (sentStep > 0) {
          await sleep(getAntiBanDelayMs());
        }
        sentStep += 1;

        const mentionAll = group.mentionMode === "all";
        const mentions = group.mentionMode === "selected" ? group.mentionJids : undefined;
        const waGroupIntro = resolveWhatsAppItineraryIntro({
          mode,
          tone: messageTone,
          senderName: resolvedSenderName,
          categoryLabel: resolvedCategoryLabel,
          sessionCount: sessions.length,
          customIntroMessage,
        });

        const res = await sendWhatsAppMessage({
          to: group.id,
          message: buildItineraryWhatsApp({
            mode,
            subject,
            senderName: resolvedSenderName,
            categoryLabel: resolvedCategoryLabel,
            customIntroMessage: waGroupIntro,
            sessions,
            isGroup: true,
          }),
          mentionAll,
          mentions,
        });

        groupResults.push({
          id: group.id,
          name: group.name,
          ok: res.ok,
          ...(res.messageId ? { messageId: res.messageId } : {}),
          ...(res.error ? { error: res.error } : {}),
          mentionMode: group.mentionMode,
          mentionedCount:
            res.mentionedCount ??
            (group.mentionMode === "selected" ? group.mentionJids.length : 0),
        });
      }

      return { personalResults, groupResults };
    };

    const waPromise = sendWa ? runSequentialWa() : Promise.resolve(null);

    const [emailSettled, waSettled] = await Promise.allSettled([emailPromise, waPromise]);

    const emailResult =
      emailSettled.status === "fulfilled" ? emailSettled.value : null;
    const emailError =
      emailSettled.status === "rejected"
        ? emailSettled.reason instanceof Error
          ? emailSettled.reason.message
          : "Gagal mengirim email itinerary."
        : undefined;

    const waData =
      waSettled.status === "fulfilled" && waSettled.value
        ? waSettled.value
        : { personalResults: [], groupResults: [] };

    const waResults = waData.personalResults;
    const waGroupResults = waData.groupResults;
    const waCombinedResults = [...waResults, ...waGroupResults];
    const waSentCount = waCombinedResults.filter((r) => r.ok).length;
    const waFailedCount = waCombinedResults.length - waSentCount;

    if (sendEmail) {
      console.info(
        `[Email] itinerary ok=${Boolean(emailResult)}${emailError ? ` err=${emailError}` : ""}`,
      );
    }
    if (sendWa) {
      console.info(
        `[WhatsApp] itinerary sent=${waSentCount}/${waCombinedResults.length} (groups=${waGroupResults.length})`,
      );
    }

    const emailOk = sendEmail && Boolean(emailResult);
    const waOk = sendWa && waSentCount > 0;

    if (!emailOk && !waOk) {
      if (sendEmail && !sendWa && emailSettled.status === "rejected") {
        throw emailSettled.reason;
      }
      return jsonError(
        emailError ?? waCombinedResults[0]?.error ?? "Gagal mengirim undangan itinerary.",
        "DELIVERY_FAILED",
        502,
      );
    }

    const allActiveOk = (!sendEmail || emailOk) && (!sendWa || waFailedCount === 0);
    const channelSummary: string[] = [];
    if (sendEmail) {
      channelSummary.push(
        emailOk ? `Email: ${emailResult!.accepted.join(", ")}` : `Email: gagal (${emailError})`,
      );
    }
    if (sendWa) {
      channelSummary.push(`WA: ${waSentCount}/${waCombinedResults.length} terkirim`);
    }

    const modeSummary = mode === "date" ? "Date Itinerary" : "Acara & Kegiatan";
    const groupLogParts = waGroupResults
      .filter((g) => g.ok)
      .map((g) => {
        const tagLabel =
          g.mentionMode === "all"
            ? g.mentionedCount > 0
              ? `Tag semua: ${g.mentionedCount} anggota`
              : "Tag semua"
            : g.mentionMode === "selected"
              ? `Tag ${g.mentionedCount} anggota`
              : "Tanpa tag";
        return `'${g.name}' (${tagLabel})`;
      });

    const logSummaryText =
      groupLogParts.length > 0 && !sendEmail && waResults.length === 0
        ? `Itinerary '${subject}' terkirim ke grup WA ${groupLogParts.join(", ")} oleh ${resolvedSenderName}.`
        : `${modeSummary} [${resolvedCategoryLabel}] "${subject}" (${sessions.length} sesi) oleh ${resolvedSenderName} (${channelSummary.join(" | ")}${groupLogParts.length > 0 ? ` | Grup: ${groupLogParts.join(", ")}` : ""}).`;

    await appendActivityLog({
      type: "itinerary_sent",
      summary: logSummaryText,
      result: allActiveOk ? "success" : "partial",
    });
    await touchDashboardVersion();

    return jsonOk(
      allActiveOk
        ? `Undangan "${subject}" berhasil dikirim (${channelSummary.join(" | ")}).`
        : `Undangan "${subject}" terkirim sebagian (${channelSummary.join(" | ")}).`,
      {
        ...(emailResult ?? {}),
        channels: {
          email: sendEmail
            ? emailOk
              ? { ok: true, accepted: emailResult!.accepted }
              : { ok: false, error: emailError }
            : { skipped: true },
          whatsapp: sendWa
            ? {
                ok: waFailedCount === 0,
                sent: waSentCount,
                total: waCombinedResults.length,
                results: waResults,
                groups: waGroupResults,
              }
            : { skipped: true },
        },
      },
      allActiveOk ? 200 : 207,
    );
  } catch (error) {
    if (error instanceof Error && error.name === "SmtpNoAcceptedRecipientsError") {
      return jsonError(error.message, "SMTP_DELIVERY_REJECTED", 502);
    }
    return handleRouteError(error, "Gagal mengirim undangan itinerary.");
  }
}
