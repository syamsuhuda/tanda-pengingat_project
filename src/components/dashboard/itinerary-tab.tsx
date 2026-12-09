"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  Lock,
  Mail,
  MessageCircle,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Ticket,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { ContactsModal } from "@/components/dashboard/contacts-modal";
import { ItineraryPreview } from "@/components/dashboard/itinerary-preview";
import {
  WhatsAppGroupPicker,
  type SelectedWhatsAppGroupDraft,
} from "@/components/dashboard/whatsapp-group-picker";
import { TimePicker24h } from "@/components/ui/time-picker-24h";
import {
  DATE_CATEGORY_PRESETS,
  DEFAULT_CATEGORY_BY_MODE,
  EVENT_CATEGORY_PRESETS,
  generateItineraryIntroMessage,
} from "@/lib/itinerary-copy";
import {
  formatDurationIndonesian,
  isValidHmTime,
  isValidYmdDate,
  resolveWibSessionUtcRange,
  suggestNextSessionSlot,
} from "@/lib/timezone";
import type {
  AlarmMinutes,
  FriendContact,
  IcsBundleMode,
  ItineraryMessageTone,
  ItinerarySessionInput,
  NormalizedItineraryMode,
  NotificationChannel,
} from "@/lib/types";

interface ItineraryTabProps {
  todayWib: string;
  defaultSenderName: string;
  partnerName: string;
  partnerEmail: string;
  partnerWhatsapp?: string;
  contacts: FriendContact[];
  contactGroups: string[];
  onContactsChanged: () => Promise<void>;
  onSentSuccess: () => Promise<void>;
}

const MAX_RECIPIENTS = 30;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface SessionDraft extends ItinerarySessionInput {
  draftId: string;
}

interface ModeDraft {
  channel: NotificationChannel;
  subject: string;
  senderName: string;
  senderDirty: boolean;
  categoryLabel: string;
  categoryIsCustom: boolean;
  messageTone: ItineraryMessageTone;
  introMessage: string;
  introEditedManually: boolean;
  alarmMinutes: AlarmMinutes;
  icsMode: IcsBundleMode;
  sessions: SessionDraft[];
  activeSessionIndex: number;
  selectedContactIds: string[];
  manualEmails: string[];
  manualEmailInput: string;
  manualEmailError: string | null;
  whatsappGroups: SelectedWhatsAppGroupDraft[];
}

type FeedbackState = {
  type: "success" | "error";
  text: string;
} | null;

const TONE_LABELS: Record<ItineraryMessageTone, string> = {
  formal: "Formal",
  natural: "Natural",
  casual: "Santai",
  custom: "Tulis Sendiri",
};

function createInitialSession(dateWib: string, suffix = 1): SessionDraft {
  return {
    draftId: `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${suffix}`,
    title: "",
    date: dateWib,
    startTime: "19:00",
    endTime: "20:30",
    locationName: "",
    mapsUrl: "",
    description: "",
  };
}

function createInitialDraft(
  mode: NormalizedItineraryMode,
  todayWib: string,
  defaultSenderName: string,
  partnerName: string,
): ModeDraft {
  const defaultCategory = DEFAULT_CATEGORY_BY_MODE[mode];
  const initialSender = mode === "date" ? defaultSenderName : "";
  return {
    channel: "email",
    subject: "",
    senderName: initialSender,
    senderDirty: false,
    categoryLabel: defaultCategory,
    categoryIsCustom: false,
    messageTone: "natural",
    introMessage: generateItineraryIntroMessage({
      mode,
      tone: "natural",
      senderName: initialSender,
      recipientName: mode === "date" ? partnerName : undefined,
      categoryLabel: defaultCategory,
      sessionCount: 1,
    }),
    introEditedManually: false,
    alarmMinutes: 30,
    icsMode: "combined",
    sessions: [createInitialSession(todayWib, 1)],
    activeSessionIndex: 0,
    selectedContactIds: [],
    manualEmails: [],
    manualEmailInput: "",
    manualEmailError: null,
    whatsappGroups: [],
  };
}

export function ItineraryTab({
  todayWib,
  defaultSenderName,
  partnerName,
  partnerEmail,
  partnerWhatsapp,
  contacts,
  contactGroups,
  onContactsChanged,
  onSentSuccess,
}: ItineraryTabProps) {
  const [mode, setMode] = useState<NormalizedItineraryMode>("date");
  const [drafts, setDrafts] = useState<Record<NormalizedItineraryMode, ModeDraft>>(() => ({
    date: createInitialDraft("date", todayWib, defaultSenderName, partnerName),
    event: createInitialDraft("event", todayWib, defaultSenderName, partnerName),
  }));
  const [feedbackByMode, setFeedbackByMode] = useState<
    Record<NormalizedItineraryMode, FeedbackState>
  >({
    date: null,
    event: null,
  });

  const [personalizationOpen, setPersonalizationOpen] = useState(false);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contactsModalOpen, setContactsModalOpen] = useState(false);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const [activeGroupFilter, setActiveGroupFilter] = useState<string>("ALL");
  const [submitting, setSubmitting] = useState(false);
  const [eventSenderError, setEventSenderError] = useState<string | null>(null);
  const eventSenderInputRef = useRef<HTMLInputElement>(null);

  const activeDraft = drafts[mode];
  const feedback = feedbackByMode[mode];
  const safeSessionIndex = Math.min(
    Math.max(activeDraft.activeSessionIndex, 0),
    Math.max(activeDraft.sessions.length - 1, 0),
  );
  const activeSession = activeDraft.sessions[safeSessionIndex] ?? activeDraft.sessions[0];

  function updateDraft(
    targetMode: NormalizedItineraryMode,
    updater: (prev: ModeDraft) => ModeDraft,
  ) {
    setDrafts((prev) => ({
      ...prev,
      [targetMode]: updater(prev[targetMode]),
    }));
  }

  function setModeFeedback(targetMode: NormalizedItineraryMode, next: FeedbackState) {
    setFeedbackByMode((prev) => ({
      ...prev,
      [targetMode]: next,
    }));
  }

  useEffect(() => {
    setDrafts((prev) => {
      const d = prev.date;
      if (d.senderDirty || d.senderName === defaultSenderName) {
        return prev;
      }
      return {
        ...prev,
        date: {
          ...d,
          senderName: defaultSenderName,
          introMessage:
            !d.introEditedManually && d.messageTone !== "custom"
              ? generateItineraryIntroMessage({
                  mode: "date",
                  tone: d.messageTone,
                  senderName: defaultSenderName,
                  recipientName: partnerName,
                  categoryLabel: d.categoryLabel,
                  sessionCount: d.sessions.length,
                })
              : d.introMessage,
        },
      };
    });
  }, [defaultSenderName, partnerName]);

  useEffect(() => {
    setDrafts((prev) => {
      const d = prev.date;
      if (d.introEditedManually || d.messageTone === "custom") return prev;
      const regenerated = generateItineraryIntroMessage({
        mode: "date",
        tone: d.messageTone,
        senderName: d.senderName.trim() || defaultSenderName,
        recipientName: partnerName,
        categoryLabel: d.categoryLabel,
        sessionCount: d.sessions.length,
      });
      if (regenerated === d.introMessage) return prev;
      return {
        ...prev,
        date: {
          ...d,
          introMessage: regenerated,
        },
      };
    });
  }, [partnerName, defaultSenderName]);

  useEffect(() => {
    if (!mobilePreviewOpen && !contactPickerOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMobilePreviewOpen(false);
        setContactPickerOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [mobilePreviewOpen, contactPickerOpen]);

  const visibleContacts = useMemo(() => {
    if (activeGroupFilter === "ALL") return contacts;
    return contacts.filter((c) => c.group === activeGroupFilter);
  }, [contacts, activeGroupFilter]);

  const contactById = useMemo(
    () => new Map(contacts.map((c) => [c.id, c])),
    [contacts],
  );

  const uniqueEventCount = useMemo(() => {
    const emailSet = new Set<string>();
    for (const id of drafts.event.selectedContactIds) {
      const contact = contactById.get(id);
      if (contact) emailSet.add(contact.email.toLowerCase());
    }
    for (const email of drafts.event.manualEmails) {
      emailSet.add(email.toLowerCase());
    }
    return emailSet.size;
  }, [contactById, drafts.event.selectedContactIds, drafts.event.manualEmails]);

  const uniqueEventWaContactCount = useMemo(() => {
    const waSet = new Set<string>();
    for (const id of drafts.event.selectedContactIds) {
      const contact = contactById.get(id);
      if (contact?.whatsapp) waSet.add(contact.whatsapp);
    }
    return waSet.size;
  }, [contactById, drafts.event.selectedContactIds]);

  const eventChannel = drafts.event.channel;
  const eventWaTargetCount =
    eventChannel === "whatsapp" || eventChannel === "both"
      ? uniqueEventWaContactCount + drafts.event.whatsappGroups.length
      : 0;
  const eventTotalTargetCount =
    eventChannel === "email"
      ? uniqueEventCount
      : eventChannel === "whatsapp"
        ? eventWaTargetCount
        : uniqueEventCount + drafts.event.whatsappGroups.length;

  const currentWaTargetCount =
    mode === "date"
      ? drafts.date.channel === "whatsapp" || drafts.date.channel === "both"
        ? partnerWhatsapp
          ? 1
          : 0
        : 0
      : eventWaTargetCount;

  const effectiveRecipientCount = mode === "date" ? 1 : eventTotalTargetCount;
  const exceedsRecipientLimit =
    mode === "event" &&
    (uniqueEventCount > MAX_RECIPIENTS || drafts.event.whatsappGroups.length > 5);
  const activeCategoryPresets =
    mode === "date" ? DATE_CATEGORY_PRESETS : EVENT_CATEGORY_PRESETS;

  const mentionBadges = useMemo(() => {
    if (mode !== "event" || (eventChannel !== "whatsapp" && eventChannel !== "both")) {
      return [];
    }
    const badges: string[] = [];
    for (const g of drafts.event.whatsappGroups) {
      if (g.mentionMode === "all") {
        badges.push(
          drafts.event.whatsappGroups.length > 1 ? `${g.name}: Tag semua` : "Tag semua aktif",
        );
      } else if (g.mentionMode === "selected" && g.mentionJids.length > 0) {
        badges.push(
          drafts.event.whatsappGroups.length > 1
            ? `${g.name}: Hidetag ${g.mentionJids.length}`
            : `Hidetag: ${g.mentionJids.length} anggota`,
        );
      }
    }
    return badges;
  }, [mode, eventChannel, drafts.event.whatsappGroups]);

  const recipientSummary = useMemo(() => {
    if (mode === "date") {
      return drafts.date.channel === "whatsapp" && partnerWhatsapp
        ? `${partnerName} (WA: ${partnerWhatsapp})`
        : drafts.date.channel === "both" && partnerWhatsapp
          ? `${partnerName} (${partnerEmail} + WA)`
          : `${partnerName} (${partnerEmail})`;
    }

    const parts: string[] = [];
    if (
      (eventChannel === "whatsapp" || eventChannel === "both") &&
      drafts.event.whatsappGroups.length > 0
    ) {
      if (drafts.event.whatsappGroups.length === 1) {
        const g = drafts.event.whatsappGroups[0]!;
        const tagText =
          g.mentionMode === "all"
            ? "Tag semua"
            : g.mentionMode === "selected" && g.mentionJids.length > 0
              ? `Tag ${g.mentionJids.length} anggota`
              : "Tanpa tag";
        parts.push(`Grup: ${g.name} (${tagText})`);
      } else {
        parts.push(`${drafts.event.whatsappGroups.length} grup WA`);
      }
    }

    if ((eventChannel === "email" || eventChannel === "both") && uniqueEventCount > 0) {
      parts.push(`${uniqueEventCount} email`);
    } else if (eventChannel === "whatsapp" && uniqueEventWaContactCount > 0) {
      parts.push(`${uniqueEventWaContactCount} kontak WA`);
    }

    return parts.length > 0 ? parts.join(" · ") : "Belum ada penerima";
  }, [
    mode,
    drafts.date.channel,
    partnerName,
    partnerEmail,
    partnerWhatsapp,
    eventChannel,
    drafts.event.whatsappGroups,
    uniqueEventCount,
    uniqueEventWaContactCount,
  ]);

  const activeSessionRange = useMemo(() => {
    if (
      !activeSession ||
      !isValidYmdDate(activeSession.date) ||
      !isValidHmTime(activeSession.startTime) ||
      !isValidHmTime(activeSession.endTime) ||
      activeSession.startTime === activeSession.endTime
    ) {
      return null;
    }
    try {
      return resolveWibSessionUtcRange(
        activeSession.date,
        activeSession.startTime,
        activeSession.endTime,
      );
    } catch {
      return null;
    }
  }, [activeSession]);

  function handleModeChange(nextMode: NormalizedItineraryMode) {
    if (nextMode === mode) return;
    setMode(nextMode);
    setContactPickerOpen(false);
  }

  function handleResetDraft(targetMode: NormalizedItineraryMode = mode) {
    updateDraft(targetMode, () =>
      createInitialDraft(targetMode, todayWib, defaultSenderName, partnerName),
    );
    if (targetMode === "event") {
      setEventSenderError(null);
    }
    setModeFeedback(targetMode, null);
  }

  function patchActiveDraftAutoIntro(
    targetMode: NormalizedItineraryMode,
    patch: Partial<ModeDraft>,
  ) {
    updateDraft(targetMode, (prev) => {
      const merged: ModeDraft = { ...prev, ...patch };
      if (!merged.introEditedManually && merged.messageTone !== "custom") {
        merged.introMessage = generateItineraryIntroMessage({
          mode: targetMode,
          tone: merged.messageTone,
          senderName:
            targetMode === "date"
              ? merged.senderName.trim() || defaultSenderName
              : merged.senderName.trim(),
          recipientName: targetMode === "date" ? partnerName : undefined,
          categoryLabel: merged.categoryLabel,
          sessionCount: merged.sessions.length,
        });
      }
      return merged;
    });
  }

  function handleSelectTone(tone: ItineraryMessageTone) {
    if (tone === "custom") {
      updateDraft(mode, (prev) => ({
        ...prev,
        messageTone: "custom",
        introEditedManually: true,
      }));
      return;
    }
    updateDraft(mode, (prev) => ({
      ...prev,
      messageTone: tone,
      introEditedManually: false,
      introMessage: generateItineraryIntroMessage({
        mode,
        tone,
        senderName:
          mode === "date"
            ? prev.senderName.trim() || defaultSenderName
            : prev.senderName.trim(),
        recipientName: mode === "date" ? partnerName : undefined,
        categoryLabel: prev.categoryLabel,
        sessionCount: prev.sessions.length,
      }),
    }));
  }

  function handleResetIntroToPreset() {
    updateDraft(mode, (prev) => {
      const targetTone: ItineraryMessageTone =
        prev.messageTone === "custom" ? "natural" : prev.messageTone;
      return {
        ...prev,
        messageTone: targetTone,
        introEditedManually: false,
        introMessage: generateItineraryIntroMessage({
          mode,
          tone: targetTone,
          senderName:
            mode === "date"
              ? prev.senderName.trim() || defaultSenderName
              : prev.senderName.trim(),
          recipientName: mode === "date" ? partnerName : undefined,
          categoryLabel: prev.categoryLabel,
          sessionCount: prev.sessions.length,
        }),
      };
    });
  }

  function toggleContact(id: string) {
    updateDraft("event", (prev) => ({
      ...prev,
      selectedContactIds: prev.selectedContactIds.includes(id)
        ? prev.selectedContactIds.filter((item) => item !== id)
        : [...prev.selectedContactIds, id],
    }));
  }

  function selectAllVisibleGroup() {
    const visibleIds = visibleContacts.map((c) => c.id);
    updateDraft("event", (prev) => ({
      ...prev,
      selectedContactIds: Array.from(new Set([...prev.selectedContactIds, ...visibleIds])),
    }));
  }

  function clearVisibleGroupSelection() {
    const visibleSet = new Set(visibleContacts.map((c) => c.id));
    updateDraft("event", (prev) => ({
      ...prev,
      selectedContactIds: prev.selectedContactIds.filter((id) => !visibleSet.has(id)),
    }));
  }

  function addManualEmailChip(rawValue: string) {
    const candidates = rawValue
      .split(/[\s,;]+/)
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);

    if (candidates.length === 0) return;

    const invalid = candidates.find((email) => !EMAIL_REGEX.test(email));
    if (invalid) {
      updateDraft("event", (prev) => ({
        ...prev,
        manualEmailError: `Format email tidak valid: ${invalid}`,
      }));
      return;
    }

    updateDraft("event", (prev) => ({
      ...prev,
      manualEmails: Array.from(new Set([...prev.manualEmails, ...candidates])),
      manualEmailInput: "",
      manualEmailError: null,
    }));
  }

  function removeManualEmail(email: string) {
    updateDraft("event", (prev) => ({
      ...prev,
      manualEmails: prev.manualEmails.filter((item) => item !== email),
    }));
  }

  function updateSession(draftId: string, patch: Partial<ItinerarySessionInput>) {
    updateDraft(mode, (prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) =>
        session.draftId === draftId ? { ...session, ...patch } : session,
      ),
    }));
  }

  function addNextSession() {
    if (activeDraft.sessions.length >= 15) return;
    updateDraft(mode, (prev) => {
      const previous = prev.sessions[prev.sessions.length - 1];
      const suggested =
        previous &&
        isValidYmdDate(previous.date) &&
        isValidHmTime(previous.startTime) &&
        isValidHmTime(previous.endTime)
          ? suggestNextSessionSlot(previous.date, previous.startTime, previous.endTime)
          : { date: todayWib, startTime: "20:30", endTime: "21:30" };

      const nextSessions = [
        ...prev.sessions,
        {
          draftId: `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${prev.sessions.length + 1}`,
          title: "",
          date: suggested.date,
          startTime: suggested.startTime,
          endTime: suggested.endTime,
          locationName: "",
          mapsUrl: "",
          description: "",
        },
      ];

      const nextIntro =
        !prev.introEditedManually && prev.messageTone !== "custom"
          ? generateItineraryIntroMessage({
              mode,
              tone: prev.messageTone,
              senderName:
                mode === "date"
                  ? prev.senderName.trim() || defaultSenderName
                  : prev.senderName.trim(),
              recipientName: mode === "date" ? partnerName : undefined,
              categoryLabel: prev.categoryLabel,
              sessionCount: nextSessions.length,
            })
          : prev.introMessage;

      return {
        ...prev,
        sessions: nextSessions,
        activeSessionIndex: nextSessions.length - 1,
        introMessage: nextIntro,
      };
    });
  }

  function moveActiveSession(direction: -1 | 1) {
    const targetIndex = safeSessionIndex + direction;
    if (targetIndex < 0 || targetIndex >= activeDraft.sessions.length) return;
    updateDraft(mode, (prev) => {
      const next = [...prev.sessions];
      const currentItem = next[safeSessionIndex];
      const targetItem = next[targetIndex];
      if (!currentItem || !targetItem) return prev;
      next[safeSessionIndex] = targetItem;
      next[targetIndex] = currentItem;
      return {
        ...prev,
        sessions: next,
        activeSessionIndex: targetIndex,
      };
    });
  }

  function removeActiveSession() {
    if (activeDraft.sessions.length <= 1) return;
    updateDraft(mode, (prev) => {
      const nextSessions = prev.sessions.filter((_, idx) => idx !== safeSessionIndex);
      const nextIndex = Math.min(safeSessionIndex, nextSessions.length - 1);
      const nextIntro =
        !prev.introEditedManually && prev.messageTone !== "custom"
          ? generateItineraryIntroMessage({
              mode,
              tone: prev.messageTone,
              senderName:
                mode === "date"
                  ? prev.senderName.trim() || defaultSenderName
                  : prev.senderName.trim(),
              recipientName: mode === "date" ? partnerName : undefined,
              categoryLabel: prev.categoryLabel,
              sessionCount: nextSessions.length,
            })
          : prev.introMessage;
      return {
        ...prev,
        sessions: nextSessions,
        activeSessionIndex: Math.max(nextIndex, 0),
        introMessage: nextIntro,
      };
    });
  }

  async function submitItinerary() {
    const submittedMode = mode;
    const draft = drafts[submittedMode];
    setModeFeedback(submittedMode, null);

    let finalManualEmails = [...draft.manualEmails];
    const needsEmail = draft.channel === "email" || draft.channel === "both";
    const needsWa = draft.channel === "whatsapp" || draft.channel === "both";

    if (submittedMode === "event" && needsEmail && draft.manualEmailInput.trim()) {
      const pendingEmail = draft.manualEmailInput.trim().toLowerCase();
      if (!EMAIL_REGEX.test(pendingEmail)) {
        updateDraft("event", (prev) => ({
          ...prev,
          manualEmailError: `Format email tidak valid: ${pendingEmail}`,
        }));
        setModeFeedback(submittedMode, {
          type: "error",
          text: `Format email manual tidak valid: ${pendingEmail}`,
        });
        return;
      }
      finalManualEmails = Array.from(new Set([...finalManualEmails, pendingEmail]));
    }

    if (submittedMode === "event" && !draft.senderName.trim()) {
      const msg = "Isi nama pengirim dulu sebelum kirim undangan acara ya.";
      setEventSenderError(msg);
      setModeFeedback(submittedMode, { type: "error", text: msg });
      eventSenderInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      eventSenderInputRef.current?.focus();
      return;
    }

    const cleanSubject = draft.subject.trim() || draft.sessions[0]?.title.trim() || "";
    if (!cleanSubject) {
      setModeFeedback(submittedMode, {
        type: "error",
        text: "Isi judul undangan atau nama kegiatan Sesi 1 dulu ya.",
      });
      return;
    }

    if (submittedMode === "date" && needsWa && !partnerWhatsapp) {
      setModeFeedback(submittedMode, {
        type: "error",
        text: "Nomor WhatsApp pasangan belum diisi di Pengaturan Bot.",
      });
      return;
    }

    if (submittedMode === "event") {
      const hasEmailTargets = draft.selectedContactIds.length > 0 || finalManualEmails.length > 0;
      const hasWaContacts = draft.selectedContactIds.some((id) => Boolean(contactById.get(id)?.whatsapp));
      const hasWaGroups = draft.whatsappGroups.length > 0;
      const hasWaTargets = hasWaContacts || hasWaGroups;

      if (draft.channel === "email" && !hasEmailTargets) {
        setModeFeedback(submittedMode, {
          type: "error",
          text: "Pilih minimal satu kontak atau ketik alamat email penerima.",
        });
        return;
      }
      if (draft.channel === "whatsapp" && !hasWaTargets) {
        setModeFeedback(submittedMode, {
          type: "error",
          text: "Pilih minimal satu grup WhatsApp atau kontak yang punya nomor WhatsApp.",
        });
        return;
      }
      if (draft.channel === "both" && !hasEmailTargets && !hasWaTargets) {
        setModeFeedback(submittedMode, {
          type: "error",
          text: "Pilih minimal satu penerima Email atau Grup WhatsApp.",
        });
        return;
      }
    }

    if (submittedMode === "event" && uniqueEventCount > MAX_RECIPIENTS) {
      setModeFeedback(submittedMode, {
        type: "error",
        text: `Maksimal ${MAX_RECIPIENTS} penerima unik dalam satu kiriman.`,
      });
      return;
    }

    if (submittedMode === "event" && draft.whatsappGroups.length > 5) {
      setModeFeedback(submittedMode, {
        type: "error",
        text: "Maksimal 5 grup WhatsApp per sekali kirim demi keamanan akun.",
      });
      return;
    }

    for (let i = 0; i < draft.sessions.length; i += 1) {
      const s = draft.sessions[i];
      if (!s) continue;
      if (!s.title.trim()) {
        updateDraft(submittedMode, (prev) => ({ ...prev, activeSessionIndex: i }));
        setModeFeedback(submittedMode, {
          type: "error",
          text: `Nama kegiatan di Sesi ${i + 1} belum diisi nih.`,
        });
        return;
      }
      if (s.startTime === s.endTime) {
        updateDraft(submittedMode, (prev) => ({ ...prev, activeSessionIndex: i }));
        setModeFeedback(submittedMode, {
          type: "error",
          text: `Jam selesai di Sesi ${i + 1} nggak boleh sama dengan jam mulai.`,
        });
        return;
      }
    }

    setSubmitting(true);

    const resolvedSenderName =
      submittedMode === "date"
        ? draft.senderName.trim() || defaultSenderName
        : draft.senderName.trim();
    const resolvedCategoryLabel =
      draft.categoryLabel.trim() || DEFAULT_CATEGORY_BY_MODE[submittedMode];

    try {
      const response = await fetch("/api/itinerary/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: submittedMode,
          channel: draft.channel,
          senderName: resolvedSenderName,
          categoryLabel: resolvedCategoryLabel,
          messageTone: draft.messageTone,
          customIntroMessage: draft.introMessage.trim() || undefined,
          contactIds: submittedMode === "event" ? draft.selectedContactIds : [],
          manualEmails: submittedMode === "event" && needsEmail ? finalManualEmails : [],
          whatsappGroups:
            submittedMode === "event" && needsWa
              ? draft.whatsappGroups.map((g) => ({
                  id: g.id,
                  name: g.name,
                  mentionMode: g.mentionMode,
                  mentionJids: g.mentionMode === "selected" ? g.mentionJids : [],
                }))
              : [],
          subject: cleanSubject,
          alarmMinutes: draft.alarmMinutes,
          icsMode: draft.sessions.length > 1 ? draft.icsMode : "combined",
          sessions: draft.sessions.map((s) => ({
            title: s.title.trim(),
            date: s.date,
            startTime: s.startTime,
            endTime: s.endTime,
            locationName: s.locationName?.trim() || undefined,
            mapsUrl: s.mapsUrl?.trim() || undefined,
            description: s.description?.trim() || undefined,
          })),
        }),
      });

      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: {
          accepted?: string[];
          attachmentFilenames?: string[];
          channels?: {
            whatsapp?: {
              skipped?: boolean;
              sent?: number;
              total?: number;
              groups?: Array<{
                id: string;
                name: string;
                ok: boolean;
                error?: string;
                mentionMode: "none" | "all" | "selected";
                mentionedCount: number;
              }>;
            };
          };
        };
      };

      if (!response.ok || !body.ok) {
        setModeFeedback(submittedMode, {
          type: "error",
          text: body.message ?? "Gagal mengirim undangan itinerary.",
        });
        return;
      }

      const acceptedList = body.data?.accepted?.join(", ");
      const files = body.data?.attachmentFilenames?.join(", ");
      const waGroupsRes = body.data?.channels?.whatsapp?.groups ?? [];
      const groupSuccessSummary =
        waGroupsRes.length > 0
          ? waGroupsRes
              .map((g) => {
                if (!g.ok) return `${g.name} (gagal${g.error ? `: ${g.error}` : ""})`;
                const tagInfo =
                  g.mentionMode === "all"
                    ? g.mentionedCount > 0
                      ? `Tag semua: ${g.mentionedCount} anggota`
                      : "Tag semua"
                    : g.mentionMode === "selected"
                      ? `Tag ${g.mentionedCount} anggota`
                      : "Tanpa tag";
                return `${g.name} (${tagInfo})`;
              })
              .join(", ")
          : "";

      updateDraft(submittedMode, () =>
        createInitialDraft(submittedMode, todayWib, defaultSenderName, partnerName),
      );

      setModeFeedback(submittedMode, {
        type: "success",
        text: `${body.message ?? "Undangan udah terkirim!"}${acceptedList ? ` Email: ${acceptedList}.` : ""}${files ? ` Lampiran: ${files}.` : ""}${groupSuccessSummary ? ` Grup WA: ${groupSuccessSummary}.` : ""}`,
      });
      await onSentSuccess();
    } catch {
      setModeFeedback(submittedMode, {
        type: "error",
        text: "Koneksi gagal saat mengirim undangan. Coba lagi sebentar lagi ya.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitItinerary();
  }

  const feedbackBanner = feedback ? (
    <div
      role={feedback.type === "error" ? "alert" : "status"}
      className={`flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-xs font-bold leading-relaxed ${
        feedback.type === "error"
          ? "bg-[var(--pastel-red-bg)] text-[var(--pastel-red-fg)]"
          : "bg-[var(--pastel-green-bg)] text-[var(--pastel-green-fg)]"
      }`}
    >
      {feedback.type === "error" ? (
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
      ) : (
        <Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
      )}
      <span>{feedback.text}</span>
    </div>
  ) : null;

  const actionControls = (
    <div className="space-y-2.5">
      {feedbackBanner}
      {submitting && currentWaTargetCount > 1 ? (
        <p className="text-center text-xs font-semibold text-[var(--ink-secondary)]">
          Lagi kirim bertahap dengan jeda aman...
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void submitItinerary()}
          disabled={submitting || exceedsRecipientLimit}
          className="btn-hero inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold disabled:opacity-60"
        >
          <Send className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          <span>
            {submitting
              ? currentWaTargetCount > 1
                ? "Mengirim bertahap..."
                : "Mengirim..."
              : `Kirim Undangan (${effectiveRecipientCount})`}
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleResetDraft(mode)}
          disabled={submitting}
          title="Reset draft mode ini"
          className="btn-secondary inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
          Undangan &amp; Itinerary
        </h1>
        <p className="mt-0.5 text-sm font-medium text-[var(--ink-secondary)]">
          Susun rencana ringkas per sesi dan kirim undangan kalender siap klik.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start lg:gap-5">
        <form onSubmit={handleFormSubmit} className="space-y-4 lg:col-span-7" noValidate>
          {/* 1. Mode & Penerima */}
          <section
            aria-labelledby="recipient-mode-heading"
            className="stationery-card min-w-0 overflow-hidden p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="recipient-mode-heading"
                className="font-display text-base font-extrabold text-[var(--ink-primary)]"
              >
                Mode &amp; Penerima
              </h2>
              <span className="font-mono-num rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3 py-0.5 text-xs font-extrabold text-[var(--hero-dark)]">
                {mode === "date"
                  ? "Pasangan aktif"
                  : eventChannel === "whatsapp"
                    ? `${drafts.event.whatsappGroups.length} / 5 grup${uniqueEventWaContactCount > 0 ? ` · ${uniqueEventWaContactCount} kontak` : ""}`
                    : eventChannel === "both"
                      ? `${uniqueEventCount} email · ${drafts.event.whatsappGroups.length} grup`
                      : `${uniqueEventCount} / ${MAX_RECIPIENTS} penerima`}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Mode penerima undangan"
              className="mt-3 grid grid-cols-2 gap-1.5 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1"
            >
              <button
                type="button"
                role="radio"
                aria-checked={mode === "date"}
                onClick={() => handleModeChange("date")}
                className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-extrabold whitespace-nowrap sm:text-sm ${
                  mode === "date"
                    ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                    : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <Heart className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Date Itinerary</span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={mode === "event"}
                onClick={() => handleModeChange("event")}
                className={`tactile-squish inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-xs font-extrabold whitespace-nowrap sm:text-sm ${
                  mode === "event"
                    ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                    : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                }`}
              >
                <CalendarDays className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>Acara &amp; Kegiatan</span>
              </button>
            </div>

            <div className="mt-3.5">
              <span className="block text-xs font-bold text-[var(--ink-primary)]">
                Kanal Pengiriman
              </span>
              <div
                role="radiogroup"
                aria-label="Kanal pengiriman undangan"
                className="mt-1.5 grid min-h-[44px] grid-cols-3 gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-1"
              >
                {(
                  [
                    { value: "email", label: "Email", icon: Mail },
                    { value: "whatsapp", label: "WhatsApp", icon: MessageCircle },
                    { value: "both", label: "Keduanya", icon: Send },
                  ] as const
                ).map((opt) => {
                  const Icon = opt.icon;
                  const isDisabled =
                    mode === "date" && opt.value !== "email" && !partnerWhatsapp;
                  const isSelected = activeDraft.channel === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={isDisabled}
                      onClick={() =>
                        updateDraft(mode, (prev) => ({
                          ...prev,
                          channel: opt.value,
                        }))
                      }
                      className={`tactile-squish inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-extrabold disabled:cursor-not-allowed disabled:opacity-45 sm:gap-1.5 sm:px-2 sm:text-xs ${
                        isSelected
                          ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                          : "border-2 border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
              {mode === "date" && !partnerWhatsapp ? (
                <p className="mt-1.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                  Isi nomor WhatsApp pasangan di Absen &gt; Pengaturan Bot buat kirim lewat WhatsApp.
                </p>
              ) : null}
            </div>

            {mode === "date" ? (
              <div className="mt-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
                    <p className="truncate text-xs font-extrabold text-[var(--ink-primary)] sm:text-sm">
                      {partnerName}{" "}
                      <span className="font-medium text-[var(--ink-secondary)]">({partnerEmail})</span>
                    </p>
                  </div>
                  <span className="rounded-full border border-[var(--border-ink)] bg-[var(--pastel-green-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--pastel-green-fg)]">
                    Sinkron Absen
                  </span>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="date-sender-name-primary"
                      className="block text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Nama Pengirim
                    </label>
                    {drafts.date.senderName.trim() !== defaultSenderName ? (
                      <button
                        type="button"
                        onClick={() =>
                          patchActiveDraftAutoIntro("date", {
                            senderName: defaultSenderName,
                            senderDirty: false,
                          })
                        }
                        className="text-xs font-bold text-[var(--hero-dark)] hover:underline"
                      >
                        Default ({defaultSenderName})
                      </button>
                    ) : null}
                  </div>
                  <input
                    id="date-sender-name-primary"
                    type="text"
                    maxLength={60}
                    value={drafts.date.senderName}
                    onChange={(event) =>
                      patchActiveDraftAutoIntro("date", {
                        senderName: event.target.value,
                        senderDirty: true,
                      })
                    }
                    placeholder={defaultSenderName}
                    className="stationery-input mt-1 min-h-[44px] w-full px-3.5 text-base sm:text-sm"
                  />
                  <p className="mt-1 text-[11px] font-medium text-[var(--ink-secondary)]">
                    Otomatis pakai nama pengirim pasangan, tapi bisa diubah khusus buat undangan ini.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-3.5 space-y-3">
                <div>
                  <label
                    htmlFor="event-sender-name-primary"
                    className="block text-xs font-bold text-[var(--ink-primary)]"
                  >
                    Nama Pengirim <span className="text-[var(--pastel-red-fg)]">*</span>
                  </label>
                  <input
                    ref={eventSenderInputRef}
                    id="event-sender-name-primary"
                    type="text"
                    required
                    maxLength={60}
                    aria-invalid={Boolean(eventSenderError)}
                    value={drafts.event.senderName}
                    onChange={(event) => {
                      if (eventSenderError) setEventSenderError(null);
                      patchActiveDraftAutoIntro("event", {
                        senderName: event.target.value,
                        senderDirty: true,
                      });
                    }}
                    placeholder="Tulis namamu atau nama penyelenggara"
                    className={`stationery-input mt-1 min-h-[44px] w-full px-3.5 text-base sm:text-sm ${
                      eventSenderError ? "border-[var(--pastel-red-fg)] bg-[var(--pastel-red-bg)]" : ""
                    }`}
                  />
                  {eventSenderError ? (
                    <p role="alert" className="mt-1 text-xs font-bold text-[var(--pastel-red-fg)]">
                      {eventSenderError}
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] font-medium text-[var(--ink-secondary)]">
                      Nama ini tampil sebagai pengirim undangan di Gmail &amp; Google Calendar penerima.
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setContactPickerOpen(true)}
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-extrabold"
                  >
                    <Users className="h-4 w-4 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
                    <span>Pilih dari Kontak ({drafts.event.selectedContactIds.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setContactsModalOpen(true)}
                    className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-xs font-bold"
                  >
                    <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    <span>Kelola</span>
                  </button>

                  {eventChannel !== "whatsapp" ? (
                    <div className="flex w-full gap-1.5 sm:min-w-[210px] sm:flex-1">
                      <input
                        id="manual-email-input"
                        type="email"
                        value={drafts.event.manualEmailInput}
                        onChange={(event) =>
                          updateDraft("event", (prev) => ({
                            ...prev,
                            manualEmailInput: event.target.value,
                            manualEmailError: null,
                          }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === ",") {
                            event.preventDefault();
                            addManualEmailChip(drafts.event.manualEmailInput);
                          }
                        }}
                        placeholder="Ketik email + Enter"
                        className="stationery-input min-h-[44px] min-w-0 flex-1 px-3 text-base sm:text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => addManualEmailChip(drafts.event.manualEmailInput)}
                        className="btn-secondary min-h-[44px] shrink-0 rounded-full px-4 text-xs font-extrabold"
                      >
                        Tambah
                      </button>
                    </div>
                  ) : null}
                </div>

                {drafts.event.manualEmailError && eventChannel !== "whatsapp" ? (
                  <p role="alert" className="text-xs font-bold text-[var(--pastel-red-fg)]">
                    {drafts.event.manualEmailError}
                  </p>
                ) : null}

                {drafts.event.selectedContactIds.length > 0 ||
                (eventChannel !== "whatsapp" && drafts.event.manualEmails.length > 0) ? (
                  <div className="flex flex-wrap gap-1.5">
                    {drafts.event.selectedContactIds.map((id) => {
                      const c = contactById.get(id);
                      if (!c) return null;
                      return (
                        <span
                          key={id}
                          className="inline-flex max-w-full items-center gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] py-1 pr-1 pl-3 text-xs font-bold text-[var(--hero-dark)]"
                        >
                          <span className="max-w-[180px] truncate sm:max-w-none">{c.name}</span>
                          <button
                            type="button"
                            onClick={() => toggleContact(id)}
                            aria-label={`Hapus ${c.name}`}
                            className="tactile-squish inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-[var(--surface-white)]"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                          </button>
                        </span>
                      );
                    })}
                    {eventChannel !== "whatsapp"
                      ? drafts.event.manualEmails.map((email) => (
                          <span
                            key={email}
                            className="inline-flex max-w-full items-center gap-1 rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] py-1 pr-1 pl-3 text-xs font-bold text-[var(--ink-primary)]"
                          >
                            <span className="max-w-[180px] truncate sm:max-w-none">{email}</span>
                            <button
                              type="button"
                              onClick={() => removeManualEmail(email)}
                              aria-label={`Hapus ${email}`}
                              className="tactile-squish inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full hover:bg-[var(--hero-tint)]"
                            >
                              <X className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
                            </button>
                          </span>
                        ))
                      : null}
                  </div>
                ) : null}

                <WhatsAppGroupPicker
                  active={eventChannel === "whatsapp" || eventChannel === "both"}
                  selectedGroups={drafts.event.whatsappGroups}
                  onChange={(nextGroups) =>
                    updateDraft("event", (prev) => ({
                      ...prev,
                      whatsappGroups: nextGroups,
                    }))
                  }
                />
              </div>
            )}
          </section>

          {/* 2. Rangkaian Sesi */}
          <section
            aria-labelledby="sessions-builder-heading"
            className="stationery-card min-w-0 overflow-hidden p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="sessions-builder-heading"
                className="font-display text-base font-extrabold text-[var(--ink-primary)]"
              >
                Rangkaian Sesi ({activeDraft.sessions.length})
              </h2>
              <span className="font-mono-num rounded-full border border-[var(--border-ink)] bg-[var(--hero-tint)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--hero-dark)]">
                Zona WIB
              </span>
            </div>

            {/* Session Strip */}
            <div className="custom-scrollbar mt-3 flex snap-x snap-mandatory items-center gap-2 overflow-x-auto pb-1">
              {activeDraft.sessions.map((session, idx) => {
                const isSelected = idx === safeSessionIndex;
                return (
                  <button
                    key={session.draftId}
                    type="button"
                    onClick={() =>
                      updateDraft(mode, (prev) => ({
                        ...prev,
                        activeSessionIndex: idx,
                      }))
                    }
                    className={`tactile-squish inline-flex min-h-[44px] shrink-0 snap-start items-center gap-2 rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-extrabold ${
                      isSelected
                        ? "bg-[var(--hero)] text-white"
                        : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                    }`}
                  >
                    <span
                      className={`font-mono-num inline-flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-extrabold ${
                        isSelected
                          ? "border-white bg-white text-[#1D4ED8]"
                          : "border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]"
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <span className="max-w-[120px] truncate">
                      {session.title.trim() || `Sesi ${idx + 1}`}
                    </span>
                    <span className="font-mono-num text-[11px] opacity-85">
                      {session.startTime}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={addNextSession}
                disabled={activeDraft.sessions.length >= 15}
                className="tactile-squish inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border-2 border-dashed border-[var(--hero)] bg-[var(--hero-tint)] px-4 text-xs font-extrabold text-[var(--hero-dark)] hover:bg-[var(--hero-soft)] disabled:opacity-45"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                <span>Sesi</span>
              </button>
            </div>

            {/* Active Session Editor */}
            {activeSession ? (
              <div className="mt-3 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-3.5 sm:p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                      Edit Sesi {safeSessionIndex + 1} dari {activeDraft.sessions.length}
                    </span>
                    {activeSessionRange ? (
                      <span className="font-mono-num rounded-full border border-[var(--border-ink)] bg-[var(--surface-white)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--hero-dark)]">
                        {formatDurationIndonesian(activeSessionRange.durationMinutes)}
                      </span>
                    ) : null}
                    {activeSessionRange?.crossesMidnight ? (
                      <span className="rounded-full border border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--pastel-amber-fg)]">
                        +1 hari
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => moveActiveSession(-1)}
                      disabled={safeSessionIndex === 0}
                      aria-label="Geser sesi ke kiri"
                      className="btn-secondary inline-flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-35"
                    >
                      <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveActiveSession(1)}
                      disabled={safeSessionIndex === activeDraft.sessions.length - 1}
                      aria-label="Geser sesi ke kanan"
                      className="btn-secondary inline-flex h-10 w-10 items-center justify-center rounded-full disabled:opacity-35"
                    >
                      <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                    </button>
                    {activeDraft.sessions.length > 1 ? (
                      <button
                        type="button"
                        onClick={removeActiveSession}
                        aria-label={`Hapus Sesi ${safeSessionIndex + 1}`}
                        className="btn-danger-pill inline-flex h-10 w-10 items-center justify-center rounded-full"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor={`session-title-${activeSession.draftId}`}
                      className="block text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Nama Kegiatan *
                    </label>
                    <input
                      id={`session-title-${activeSession.draftId}`}
                      type="text"
                      required
                      maxLength={140}
                      value={activeSession.title}
                      onChange={(event) =>
                        updateSession(activeSession.draftId, { title: event.target.value })
                      }
                      placeholder="Contoh: Ngopi sore / Makan malam / Meeting tim"
                      className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3 text-base sm:text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    <div className="min-[420px]:col-span-2 sm:col-span-1">
                      <label
                        htmlFor={`session-date-${activeSession.draftId}`}
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Tanggal (WIB)
                      </label>
                      <input
                        id={`session-date-${activeSession.draftId}`}
                        type="date"
                        required
                        value={activeSession.date}
                        onChange={(event) =>
                          updateSession(activeSession.draftId, { date: event.target.value })
                        }
                        className="stationery-input font-mono-num mt-1 min-h-[46px] w-full min-w-0 max-w-full px-3 text-base font-bold sm:text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`session-start-${activeSession.draftId}`}
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Mulai (24 Jam)
                      </label>
                      <TimePicker24h
                        id={`session-start-${activeSession.draftId}`}
                        value={activeSession.startTime}
                        onChange={(nextHm) =>
                          updateSession(activeSession.draftId, { startTime: nextHm })
                        }
                        ariaLabel="Jam mulai sesi"
                        className="mt-1"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`session-end-${activeSession.draftId}`}
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Selesai (24 Jam)
                      </label>
                      <TimePicker24h
                        id={`session-end-${activeSession.draftId}`}
                        value={activeSession.endTime}
                        onChange={(nextHm) =>
                          updateSession(activeSession.draftId, { endTime: nextHm })
                        }
                        ariaLabel="Jam selesai sesi"
                        className="mt-1"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`session-location-${activeSession.draftId}`}
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Lokasi (opsional)
                      </label>
                      <input
                        id={`session-location-${activeSession.draftId}`}
                        type="text"
                        maxLength={180}
                        value={activeSession.locationName ?? ""}
                        onChange={(event) =>
                          updateSession(activeSession.draftId, {
                            locationName: event.target.value,
                          })
                        }
                        placeholder="Nama kafe / kantor / titik temu"
                        className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3 text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`session-maps-${activeSession.draftId}`}
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Link Google Maps (opsional)
                      </label>
                      <input
                        id={`session-maps-${activeSession.draftId}`}
                        type="url"
                        value={activeSession.mapsUrl ?? ""}
                        onChange={(event) =>
                          updateSession(activeSession.draftId, { mapsUrl: event.target.value })
                        }
                        placeholder="https://maps.google.com/..."
                        className="stationery-input mt-1 min-h-[44px] w-full min-w-0 px-3 text-base sm:text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor={`session-notes-${activeSession.draftId}`}
                      className="block text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Catatan Sesi (opsional)
                    </label>
                    <textarea
                      id={`session-notes-${activeSession.draftId}`}
                      rows={2}
                      maxLength={800}
                      value={activeSession.description ?? ""}
                      onChange={(event) =>
                        updateSession(activeSession.draftId, {
                          description: event.target.value,
                        })
                      }
                      placeholder="Dress code, titik kumpul, atau catatan singkat lainnya..."
                      className="stationery-input mt-1 w-full min-w-0 px-3 py-2 text-base sm:text-sm"
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* 3. Judul & Opsi Personalisasi */}
          <section
            aria-labelledby="email-personalization-heading"
            className="stationery-card min-w-0 overflow-hidden p-4 sm:p-5"
          >
            <div>
              <label
                htmlFor="itinerary-subject"
                className="block text-xs font-bold text-[var(--ink-primary)]"
              >
                Judul Undangan / Subjek Email
              </label>
              <input
                id="itinerary-subject"
                type="text"
                maxLength={140}
                value={activeDraft.subject}
                onChange={(event) =>
                  updateDraft(mode, (prev) => ({ ...prev, subject: event.target.value }))
                }
                placeholder={
                  mode === "date"
                    ? "Contoh: Weekend Date di Jakarta Selatan"
                    : "Contoh: Kumpul Akhir Pekan"
                }
                className="stationery-input mt-1 min-h-[44px] w-full px-3.5 text-base sm:text-sm"
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3.5 py-2.5">
              <p className="text-xs font-medium text-[var(--ink-secondary)]">
                <strong className="font-extrabold text-[var(--ink-primary)]">
                  {activeDraft.categoryLabel.trim() || DEFAULT_CATEGORY_BY_MODE[mode]}
                </strong>
                {" · "}
                Gaya {TONE_LABELS[activeDraft.messageTone]}
                {" · "}
                Pengingat {activeDraft.alarmMinutes}m
              </p>

              <button
                type="button"
                id="email-personalization-heading"
                aria-expanded={personalizationOpen}
                onClick={() => setPersonalizationOpen((prev) => !prev)}
                className="btn-secondary inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-3.5 text-xs font-extrabold"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
                <span>{personalizationOpen ? "Tutup Opsi" : "Ubah Tampilan"}</span>
                {personalizationOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                )}
              </button>
            </div>

            {personalizationOpen ? (
              <div className="mt-3.5 space-y-4 border-t-2 border-[var(--border-ink)] pt-3.5">
                <div
                  className={`grid grid-cols-1 gap-3 ${
                    activeDraft.sessions.length > 1 ? "sm:grid-cols-2" : ""
                  }`}
                >
                  <div>
                    <label
                      htmlFor="itinerary-alarm-select"
                      className="block text-xs font-bold text-[var(--ink-primary)]"
                    >
                      Pengingat Kalender
                    </label>
                    <select
                      id="itinerary-alarm-select"
                      value={activeDraft.alarmMinutes}
                      onChange={(event) =>
                        updateDraft(mode, (prev) => ({
                          ...prev,
                          alarmMinutes: Number(event.target.value) as AlarmMinutes,
                        }))
                      }
                      className="stationery-input mt-1 min-h-[44px] w-full px-3 text-base font-semibold sm:text-sm"
                    >
                      <option value={15}>15 menit sebelum</option>
                      <option value={30}>30 menit sebelum</option>
                      <option value={60}>1 jam sebelum</option>
                    </select>
                  </div>

                  {activeDraft.sessions.length > 1 ? (
                    <div>
                      <label
                        htmlFor="ics-mode-select"
                        className="block text-xs font-bold text-[var(--ink-primary)]"
                      >
                        Mode Lampiran Kalender ({activeDraft.sessions.length} sesi)
                      </label>
                      <select
                        id="ics-mode-select"
                        value={activeDraft.icsMode}
                        onChange={(event) =>
                          updateDraft(mode, (prev) => ({
                            ...prev,
                            icsMode: event.target.value as IcsBundleMode,
                          }))
                        }
                        className="stationery-input mt-1 min-h-[44px] w-full px-3 text-base font-semibold sm:text-sm"
                      >
                        <option value="combined">Semua sesi dalam 1 file .ics</option>
                        <option value="separate">Terpisah 1 file .ics per sesi</option>
                      </select>
                    </div>
                  ) : null}
                </div>

                <div>
                  <span className="block text-xs font-bold text-[var(--ink-primary)]">
                    Kategori Kegiatan (Badge Email)
                  </span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {activeCategoryPresets.map((preset) => {
                      const active =
                        !activeDraft.categoryIsCustom && activeDraft.categoryLabel === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() =>
                            patchActiveDraftAutoIntro(mode, {
                              categoryLabel: preset,
                              categoryIsCustom: false,
                            })
                          }
                          className={`tactile-squish min-h-[38px] rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-bold ${
                            active
                              ? "bg-[var(--hero)] text-white"
                              : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() =>
                        updateDraft(mode, (prev) => ({ ...prev, categoryIsCustom: true }))
                      }
                      className={`tactile-squish min-h-[38px] rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-bold ${
                        activeDraft.categoryIsCustom
                          ? "bg-[var(--hero)] text-white"
                          : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                      }`}
                    >
                      Tulis Sendiri
                    </button>
                  </div>

                  {activeDraft.categoryIsCustom ? (
                    <input
                      id="itinerary-custom-category"
                      type="text"
                      maxLength={40}
                      value={activeDraft.categoryLabel}
                      onChange={(event) =>
                        patchActiveDraftAutoIntro(mode, { categoryLabel: event.target.value })
                      }
                      placeholder="Contoh: Syukuran Rumah, Rapat Tim, Roadtrip..."
                      className="stationery-input mt-2 min-h-[44px] w-full px-3.5 text-base sm:text-sm"
                    />
                  ) : null}
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="block text-xs font-bold text-[var(--ink-primary)]">
                      Gaya Bahasa &amp; Pesan Pembuka
                    </span>
                    {activeDraft.introEditedManually ? (
                      <div className="flex items-center gap-2">
                        <span className="rounded-full border border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--pastel-amber-fg)]">
                          Diedit manual
                        </span>
                        <button
                          type="button"
                          onClick={handleResetIntroToPreset}
                          className="inline-flex items-center gap-1 text-xs font-bold text-[var(--hero-dark)] hover:underline"
                        >
                          <RotateCcw className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                          <span>Reset preset</span>
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(["formal", "natural", "casual", "custom"] as const).map((toneVal) => {
                      const active = activeDraft.messageTone === toneVal;
                      return (
                        <button
                          key={toneVal}
                          type="button"
                          onClick={() => handleSelectTone(toneVal)}
                          className={`tactile-squish min-h-[38px] rounded-full border-2 border-[var(--border-ink)] px-3.5 text-xs font-bold ${
                            active
                              ? "bg-[var(--hero)] text-white"
                              : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                          }`}
                        >
                          {TONE_LABELS[toneVal]}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    id="itinerary-intro-message"
                    rows={3}
                    maxLength={600}
                    value={activeDraft.introMessage}
                    onChange={(event) =>
                      updateDraft(mode, (prev) => ({
                        ...prev,
                        introMessage: event.target.value,
                        introEditedManually: true,
                      }))
                    }
                    placeholder="Tulis pesan pembuka undangan di sini..."
                    className="stationery-input mt-2 w-full px-3.5 py-2.5 text-base leading-relaxed sm:text-sm"
                  />
                  <p className="font-mono-num mt-1 text-right text-[11px] font-semibold text-[var(--ink-secondary)]">
                    {activeDraft.introMessage.length} / 600
                  </p>
                </div>
              </div>
            ) : null}
          </section>

          {/* Bar Aksi Mobile (< lg) */}
          <div className="stationery-card space-y-2.5 p-4 lg:hidden">
            {actionControls}
            <button
              type="button"
              onClick={() => setMobilePreviewOpen(true)}
              className="btn-secondary inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full px-4 text-xs font-extrabold"
            >
              <Ticket className="h-4 w-4 text-[var(--hero)]" strokeWidth={2} aria-hidden="true" />
              <span>Lihat Pratinjau Tiket ({activeDraft.sessions.length} sesi)</span>
            </button>
          </div>
        </form>

        {/* Kolom Kanan Desktop: Sticky Live Preview */}
        <div className="hidden lg:col-span-5 lg:block">
          <ItineraryPreview
            mode={mode}
            senderName={activeDraft.senderName}
            categoryLabel={activeDraft.categoryLabel}
            introMessage={activeDraft.introMessage}
            recipientCount={effectiveRecipientCount}
            recipientSummary={recipientSummary}
            mentionBadges={mentionBadges}
            partnerName={partnerName}
            subject={activeDraft.subject || activeDraft.sessions[0]?.title || ""}
            alarmMinutes={activeDraft.alarmMinutes}
            icsMode={activeDraft.icsMode}
            sessions={activeDraft.sessions}
            activeSessionIndex={safeSessionIndex}
            onSelectSession={(idx) =>
              updateDraft(mode, (prev) => ({ ...prev, activeSessionIndex: idx }))
            }
            footerActions={actionControls}
          />
        </div>
      </div>

      {/* Bottom Sheet / Modal Pemilih Kontak */}
      {contactPickerOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setContactPickerOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pilih penerima dari daftar kontak"
            className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
              <div>
                <h3 className="font-display text-base font-extrabold text-[var(--ink-primary)]">
                  Pilih Kontak Penerima
                </h3>
                <p className="font-mono-num text-xs font-semibold text-[var(--ink-secondary)]">
                  {uniqueEventCount} / {MAX_RECIPIENTS} penerima dipilih
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContactPickerOpen(false)}
                aria-label="Tutup pemilih kontak"
                className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>

            <div className="custom-scrollbar flex-1 space-y-3 overflow-y-auto overscroll-contain p-5">
              {contacts.length === 0 ? (
                <div className="stationery-dashed-box p-4 text-xs font-medium text-[var(--ink-secondary)]">
                  Belum ada kontak tersimpan nih. Klik <strong className="text-[var(--ink-primary)]">Kelola Kontak</strong> buat tambahin daftar kontak.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter grup kontak">
                      <button
                        type="button"
                        onClick={() => setActiveGroupFilter("ALL")}
                        className={`tactile-squish min-h-[36px] rounded-full border-2 border-[var(--border-ink)] px-3 text-xs font-bold ${
                          activeGroupFilter === "ALL"
                            ? "bg-[var(--hero)] text-white"
                            : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                        }`}
                      >
                        Semua ({contacts.length})
                      </button>
                      {contactGroups.map((grp) => (
                        <button
                          key={grp}
                          type="button"
                          onClick={() => setActiveGroupFilter(grp)}
                          className={`tactile-squish min-h-[36px] rounded-full border-2 border-[var(--border-ink)] px-3 text-xs font-bold ${
                            activeGroupFilter === grp
                              ? "bg-[var(--hero)] text-white"
                              : "bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                          }`}
                        >
                          {grp}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={selectAllVisibleGroup}
                        className="font-bold text-[var(--hero-dark)] hover:underline"
                      >
                        Pilih Semua
                      </button>
                      <span className="text-[var(--ink-secondary)]" aria-hidden="true">
                        /
                      </span>
                      <button
                        type="button"
                        onClick={clearVisibleGroupSelection}
                        className="font-bold text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:underline"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {visibleContacts.map((contact) => {
                      const checked = drafts.event.selectedContactIds.includes(contact.id);
                      return (
                        <label
                          key={contact.id}
                          className={`tactile-squish flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] px-3 py-2 text-sm ${
                            checked ? "bg-[var(--hero-soft)]" : "bg-[var(--bg-canvas)] hover:bg-[var(--hero-tint)]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleContact(contact.id)}
                            className="h-4 w-4 shrink-0 accent-[var(--hero)]"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-extrabold text-[var(--ink-primary)]">
                              {contact.name}
                            </span>
                            <span className="block truncate text-[11px] font-medium text-[var(--ink-secondary)]">
                              {contact.email} · {contact.group}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div
              className="flex items-center justify-between gap-2 border-t-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] px-5 py-3"
              style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
            >
              <button
                type="button"
                onClick={() => {
                  setContactPickerOpen(false);
                  setContactsModalOpen(true);
                }}
                className="btn-secondary inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-xs font-bold"
              >
                <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                <span>Kelola Kontak</span>
              </button>

              <button
                type="button"
                onClick={() => setContactPickerOpen(false)}
                className="btn-hero min-h-[44px] rounded-full px-5 text-xs font-extrabold"
              >
                Selesai ({drafts.event.selectedContactIds.length})
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Bottom Sheet Pratinjau Mobile */}
      {mobilePreviewOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 lg:hidden"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setMobilePreviewOpen(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pratinjau tiket undangan"
            className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-t-2 border-x-2 border-[var(--border-ink)] bg-[var(--bg-canvas)]"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-3.5">
              <span className="font-display text-base font-extrabold text-[var(--ink-primary)]">
                Pratinjau Tiket
              </span>
              <button
                type="button"
                onClick={() => setMobilePreviewOpen(false)}
                aria-label="Tutup pratinjau tiket"
                className="tactile-squish inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
              </button>
            </div>
            <div
              className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-4"
              style={{ paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))" }}
            >
              <ItineraryPreview
                mode={mode}
                senderName={activeDraft.senderName}
                categoryLabel={activeDraft.categoryLabel}
                introMessage={activeDraft.introMessage}
                recipientCount={effectiveRecipientCount}
                recipientSummary={recipientSummary}
                mentionBadges={mentionBadges}
                partnerName={partnerName}
                subject={activeDraft.subject || activeDraft.sessions[0]?.title || ""}
                alarmMinutes={activeDraft.alarmMinutes}
                icsMode={activeDraft.icsMode}
                sessions={activeDraft.sessions}
                activeSessionIndex={safeSessionIndex}
                onSelectSession={(idx) => {
                  updateDraft(mode, (prev) => ({ ...prev, activeSessionIndex: idx }));
                  setMobilePreviewOpen(false);
                }}
                sticky={false}
                footerActions={actionControls}
              />
            </div>
          </div>
        </div>
      ) : null}

      <ContactsModal
        open={contactsModalOpen}
        contacts={contacts}
        groups={contactGroups}
        onClose={() => setContactsModalOpen(false)}
        onChanged={onContactsChanged}
      />
    </div>
  );
}
