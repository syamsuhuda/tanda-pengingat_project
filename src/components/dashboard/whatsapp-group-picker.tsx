"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Loader2,
  RefreshCw,
  Search,
  Users,
} from "lucide-react";

export type GroupMentionMode = "none" | "all" | "selected";

export interface SelectedWhatsAppGroupDraft {
  id: string;
  name: string;
  participantsCount: number;
  mentionMode: GroupMentionMode;
  mentionJids: string[];
}

interface WhatsAppGroupItem {
  id: string;
  subject: string;
  participantsCount: number;
  announce: boolean;
  isBotAdmin: boolean;
}

interface EnrichedGroupParticipant {
  id: string;
  phone: string | null;
  lid: string | null;
  name: string | null;
  admin: string | null;
  isBot: boolean;
  displayName: string;
  source: "dashboard" | "whatsapp" | "phone" | "lid";
}

interface ParticipantsCacheEntry {
  loading: boolean;
  error: string | null;
  participants: EnrichedGroupParticipant[] | null;
}

interface WhatsAppGroupPickerProps {
  active: boolean;
  selectedGroups: SelectedWhatsAppGroupDraft[];
  onChange: (next: SelectedWhatsAppGroupDraft[]) => void;
  maxGroups?: number;
}

function formatSubPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.startsWith("62") && digits.length >= 10) {
    const local = digits.slice(2);
    return `+62 ${[local.slice(0, 3), local.slice(3, 7), local.slice(7)].filter(Boolean).join("-")}`;
  }
  return digits ? `+${digits}` : rawPhone;
}

export function WhatsAppGroupPicker({
  active,
  selectedGroups,
  onChange,
  maxGroups = 5,
}: WhatsAppGroupPickerProps) {
  const [groups, setGroups] = useState<WhatsAppGroupItem[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupsLoadedOnce, setGroupsLoadedOnce] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [groupSearch, setGroupSearch] = useState("");
  const [refreshCooldownSec, setRefreshCooldownSec] = useState(0);

  const [participantsByGroup, setParticipantsByGroup] = useState<
    Record<string, ParticipantsCacheEntry>
  >({});
  const [expandedMembersByGroup, setExpandedMembersByGroup] = useState<Record<string, boolean>>(
    {},
  );
  const [memberSearchByGroup, setMemberSearchByGroup] = useState<Record<string, string>>({});

  async function loadGroups(refresh = false) {
    setLoadingGroups(true);
    setGroupsError(null);
    try {
      const endpoint = refresh ? "/api/whatsapp/groups?refresh=1" : "/api/whatsapp/groups";
      const response = await fetch(endpoint, { cache: "no-store" });
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: {
          cached?: boolean;
          retryAfterSec?: number;
          groups?: WhatsAppGroupItem[];
        };
      };

      if (!response.ok || !body.ok || !body.data) {
        setGroupsError(body.message ?? "Gagal memuat daftar grup WhatsApp.");
        if (body.data?.retryAfterSec && body.data.retryAfterSec > 0) {
          setRefreshCooldownSec(body.data.retryAfterSec);
        }
        return;
      }

      setGroups(Array.isArray(body.data.groups) ? body.data.groups : []);
      if (refresh) {
        setRefreshCooldownSec(
          body.data.retryAfterSec && body.data.retryAfterSec > 0 ? body.data.retryAfterSec : 15,
        );
      }
    } catch {
      setGroupsError("Koneksi gagal saat memuat daftar grup WhatsApp.");
    } finally {
      setLoadingGroups(false);
      setGroupsLoadedOnce(true);
    }
  }

  useEffect(() => {
    if (active && !groupsLoadedOnce && !loadingGroups) {
      void loadGroups(false);
    }
  }, [active, groupsLoadedOnce, loadingGroups]);

  useEffect(() => {
    if (refreshCooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setRefreshCooldownSec((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [refreshCooldownSec]);

  async function ensureParticipantsLoaded(groupId: string) {
    const existing = participantsByGroup[groupId];
    if (existing?.loading || existing?.participants) {
      return;
    }

    setParticipantsByGroup((prev) => ({
      ...prev,
      [groupId]: { loading: true, error: null, participants: null },
    }));

    try {
      const response = await fetch(
        `/api/whatsapp/groups/${encodeURIComponent(groupId)}/participants`,
        { cache: "no-store" },
      );
      const body = (await response.json()) as {
        ok: boolean;
        message?: string;
        data?: {
          participants?: EnrichedGroupParticipant[];
        };
      };

      if (!response.ok || !body.ok || !body.data) {
        setParticipantsByGroup((prev) => ({
          ...prev,
          [groupId]: {
            loading: false,
            error: body.message ?? "Gagal memuat anggota grup.",
            participants: null,
          },
        }));
        return;
      }

      const loadedParticipants = Array.isArray(body.data.participants)
        ? body.data.participants
        : [];

      setParticipantsByGroup((prev) => ({
        ...prev,
        [groupId]: {
          loading: false,
          error: null,
          participants: loadedParticipants,
        },
      }));
    } catch {
      setParticipantsByGroup((prev) => ({
        ...prev,
        [groupId]: {
          loading: false,
          error: "Koneksi gagal saat memuat anggota grup.",
          participants: null,
        },
      }));
    }
  }

  const selectedMap = useMemo(
    () => new Map(selectedGroups.map((g) => [g.id, g])),
    [selectedGroups],
  );

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.subject.toLowerCase().includes(q));
  }, [groups, groupSearch]);

  function toggleGroup(group: WhatsAppGroupItem) {
    if (group.announce && !group.isBotAdmin) return;

    const already = selectedMap.has(group.id);
    if (already) {
      onChange(selectedGroups.filter((g) => g.id !== group.id));
      return;
    }
    if (selectedGroups.length >= maxGroups) return;

    onChange([
      ...selectedGroups,
      {
        id: group.id,
        name: group.subject,
        participantsCount: group.participantsCount,
        mentionMode: "none",
        mentionJids: [],
      },
    ]);
  }

  function updateGroupConfig(
    groupId: string,
    patch: Partial<SelectedWhatsAppGroupDraft>,
  ) {
    onChange(
      selectedGroups.map((item) => (item.id === groupId ? { ...item, ...patch } : item)),
    );
  }

  function handleMentionModeChange(groupId: string, nextMode: GroupMentionMode) {
    updateGroupConfig(groupId, { mentionMode: nextMode });
    if (nextMode === "selected") {
      setExpandedMembersByGroup((prev) => ({ ...prev, [groupId]: true }));
      void ensureParticipantsLoaded(groupId);
    }
  }

  function toggleViewMembers(groupId: string) {
    const nextOpen = !expandedMembersByGroup[groupId];
    setExpandedMembersByGroup((prev) => ({ ...prev, [groupId]: nextOpen }));
    if (nextOpen) {
      void ensureParticipantsLoaded(groupId);
    }
  }

  function toggleParticipantJid(groupId: string, participantId: string) {
    const target = selectedMap.get(groupId);
    if (!target) return;
    const exists = target.mentionJids.includes(participantId);
    const nextJids = exists
      ? target.mentionJids.filter((id) => id !== participantId)
      : [...target.mentionJids, participantId];
    updateGroupConfig(groupId, { mentionJids: nextJids });
  }

  if (!active) return null;

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
          <span className="text-xs font-bold text-[var(--ink)]">Grup WhatsApp</span>
          <span className="font-mono-num rounded-md bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ink-muted)]">
            {selectedGroups.length} / {maxGroups} grup
          </span>
        </div>

        <button
          type="button"
          onClick={() => void loadGroups(true)}
          disabled={loadingGroups || refreshCooldownSec > 0}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border-control)] bg-[var(--surface)] px-2.5 text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)] disabled:opacity-55"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loadingGroups ? "animate-spin text-[var(--accent)]" : ""}`}
            strokeWidth={2}
            aria-hidden="true"
          />
          <span>
            {loadingGroups
              ? "Memuat..."
              : refreshCooldownSec > 0
                ? `Muat Ulang (${refreshCooldownSec}d)`
                : "Muat Ulang"}
          </span>
        </button>
      </div>

      {groups.length > 5 ? (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
            strokeWidth={2}
            aria-hidden="true"
          />
          <input
            type="search"
            value={groupSearch}
            onChange={(event) => setGroupSearch(event.target.value)}
            placeholder="Cari nama grup..."
            className="min-h-[38px] w-full rounded-xl border border-[var(--border-control)] bg-[var(--surface)] pr-3 pl-8 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
          />
        </div>
      ) : null}

      {loadingGroups && groups.length === 0 ? (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-4 text-xs text-[var(--ink-muted)]">
          <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
          <span>Mengambil daftar grup WhatsApp dari gateway...</span>
        </div>
      ) : groupsError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-[var(--danger-border)] bg-[var(--danger-bg)] px-3 py-2.5 text-xs text-[var(--danger-fg)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span>{groupsError}</span>
        </div>
      ) : groups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-3 text-xs text-[var(--ink-muted)]">
          Bot WhatsApp belum tergabung ke grup mana pun atau sesi WhatsApp belum terhubung.
        </p>
      ) : filteredGroups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-3 text-xs text-[var(--ink-muted)]">
          Tidak ada grup yang cocok dengan pencarian &ldquo;{groupSearch}&rdquo;.
        </p>
      ) : (
        <div className="custom-scrollbar max-h-56 space-y-1.5 overflow-y-auto pr-1">
          {filteredGroups.map((group) => {
            const isSelected = selectedMap.has(group.id);
            const adminLocked = group.announce && !group.isBotAdmin;
            const limitDisabled = !isSelected && selectedGroups.length >= maxGroups;
            const disabled = adminLocked || limitDisabled;

            return (
              <label
                key={group.id}
                className={`flex min-h-[46px] items-start gap-2.5 rounded-xl border px-3 py-2 transition-colors ${
                  isSelected
                    ? "border-[var(--accent)] bg-[var(--accent-tint)]/70"
                    : "border-[var(--border-subtle)] bg-[var(--surface)]"
                } ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-[var(--border-control)]"}`}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={disabled}
                  onChange={() => toggleGroup(group)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-bold text-[var(--ink)]">
                      {group.subject}
                    </span>
                    <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                      · {group.participantsCount} anggota
                    </span>
                    {adminLocked ? (
                      <span className="rounded bg-[var(--warning-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--warning-fg)]">
                        Hanya Admin
                      </span>
                    ) : null}
                  </div>
                  {adminLocked ? (
                    <p className="mt-0.5 text-[11px] text-[var(--warning-fg)]">
                      Bot perlu dijadikan admin grup terlebih dahulu untuk mengirim pesan.
                    </p>
                  ) : null}
                </div>
              </label>
            );
          })}
        </div>
      )}

      {selectedGroups.length > 0 ? (
        <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
          {selectedGroups.map((selGroup) => {
            const cacheEntry = participantsByGroup[selGroup.id];
            const participants = cacheEntry?.participants ?? [];
            const nonBotParticipants = participants.filter((p) => !p.isBot);
            const isMembersOpen =
              selGroup.mentionMode === "selected" || Boolean(expandedMembersByGroup[selGroup.id]);
            const memberQuery = (memberSearchByGroup[selGroup.id] ?? "").trim().toLowerCase();
            const filteredMembers = memberQuery
              ? participants.filter(
                  (p) =>
                    p.displayName.toLowerCase().includes(memberQuery) ||
                    (p.phone ?? "").toLowerCase().includes(memberQuery),
                )
              : participants;

            return (
              <div
                key={selGroup.id}
                className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-[var(--ink)]">
                      {selGroup.name}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {selGroup.mentionMode === "all"
                        ? "Tag semua anggota: menandai anggota dengan @nama secara ringkas di bagian bawah pesan agar langsung mendapat notifikasi."
                        : selGroup.mentionMode === "selected"
                          ? selGroup.mentionJids.length > 0
                            ? `Tag ${selGroup.mentionJids.length} anggota: menandai anggota terpilih dengan @nama secara ringkas di bagian bawah pesan.`
                            : "Pilih anggota yang ingin ditandai dengan @nama di bagian bawah pesan."
                          : "Tanpa tag (paling aman, tidak mengirim notifikasi mention)."}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleViewMembers(selGroup.id)}
                    className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
                  >
                    {isMembersOpen ? "Tutup Anggota" : "Lihat Anggota"}
                  </button>
                </div>

                <div
                  role="radiogroup"
                  aria-label={`Mode mention untuk ${selGroup.name}`}
                  className="grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-1"
                >
                  {(
                    [
                      { value: "none", label: "Tanpa Tag" },
                      { value: "all", label: "Tag Semua" },
                      { value: "selected", label: "Pilih Anggota" },
                    ] as const
                  ).map((opt) => {
                    const activeOpt = selGroup.mentionMode === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={activeOpt}
                        onClick={() => handleMentionModeChange(selGroup.id, opt.value)}
                        className={`min-h-[34px] rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                          activeOpt
                            ? "bg-[var(--surface)] text-[var(--ink)] shadow-xs ring-1 ring-[var(--border-subtle)]"
                            : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {selGroup.mentionMode === "all" && selGroup.participantsCount > 50 ? (
                  <p className="flex items-start gap-1.5 rounded-lg bg-[var(--warning-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--warning-fg)]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                    <span>
                      Grup besar (&gt;50 anggota): gunakan Tag Semua seperlunya agar akun bot tetap aman.
                    </span>
                  </p>
                ) : null}

                {selGroup.mentionMode === "selected" && selGroup.mentionJids.length === 0 ? (
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    Belum ada anggota dipilih — pesan akan dikirim tanpa tag sampai minimal 1 anggota dicentang.
                  </p>
                ) : null}

                {isMembersOpen ? (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                    {cacheEntry?.loading ? (
                      <div className="flex items-center gap-2 py-2 text-xs text-[var(--ink-muted)]">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" strokeWidth={2} aria-hidden="true" />
                        <span>Memuat daftar anggota...</span>
                      </div>
                    ) : cacheEntry?.error ? (
                      <p className="text-xs text-[var(--danger-fg)]">{cacheEntry.error}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono-num text-[11px] text-[var(--ink-muted)]">
                            {selGroup.mentionMode === "selected"
                              ? `${selGroup.mentionJids.length} dari ${nonBotParticipants.length} anggota dipilih`
                              : `${participants.length} anggota (${nonBotParticipants.length} non-bot)`}
                          </span>

                          {selGroup.mentionMode === "selected" && nonBotParticipants.length > 0 ? (
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  updateGroupConfig(selGroup.id, {
                                    mentionJids: nonBotParticipants.map((p) => p.id),
                                  })
                                }
                                className="font-semibold text-[var(--accent)] hover:underline"
                              >
                                Pilih Semua
                              </button>
                              <span className="text-[var(--ink-muted)]" aria-hidden="true">
                                /
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateGroupConfig(selGroup.id, { mentionJids: [] })
                                }
                                className="font-semibold text-[var(--ink-muted)] hover:text-[var(--ink)] hover:underline"
                              >
                                Kosongkan
                              </button>
                            </div>
                          ) : null}
                        </div>

                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-muted)]"
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                          <input
                            type="search"
                            value={memberSearchByGroup[selGroup.id] ?? ""}
                            onChange={(event) =>
                              setMemberSearchByGroup((prev) => ({
                                ...prev,
                                [selGroup.id]: event.target.value,
                              }))
                            }
                            placeholder="Cari nama atau nomor..."
                            className="min-h-[36px] w-full rounded-lg border border-[var(--border-control)] bg-[var(--surface-elevated)] pr-2.5 pl-8 text-xs text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
                          />
                        </div>

                        <div className="custom-scrollbar max-h-52 space-y-1 overflow-y-auto pr-1">
                          {filteredMembers.map((member) => {
                            const isChecked = selGroup.mentionJids.includes(member.id);
                            const isSelectable = selGroup.mentionMode === "selected" && !member.isBot;
                            const showSubPhone =
                              member.phone &&
                              (member.source === "dashboard" || member.source === "whatsapp");

                            return (
                              <label
                                key={member.id}
                                className={`flex min-h-[40px] items-center gap-2.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                                  isChecked && selGroup.mentionMode === "selected"
                                    ? "border-[var(--accent)] bg-[var(--accent-tint)]/60"
                                    : "border-[var(--border-subtle)] bg-[var(--surface-elevated)]"
                                } ${isSelectable ? "cursor-pointer hover:border-[var(--border-control)]" : ""}`}
                              >
                                {selGroup.mentionMode === "selected" ? (
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    disabled={member.isBot}
                                    onChange={() => toggleParticipantJid(selGroup.id, member.id)}
                                    className="h-3.5 w-3.5 shrink-0 accent-[var(--accent)] disabled:opacity-40"
                                  />
                                ) : (
                                  <Check
                                    className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]/50"
                                    strokeWidth={2}
                                    aria-hidden="true"
                                  />
                                )}

                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate font-semibold text-[var(--ink)]">
                                      {member.displayName}
                                    </span>
                                    {member.isBot ? (
                                      <span className="rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-muted)]">
                                        Bot
                                      </span>
                                    ) : null}
                                    {member.admin ? (
                                      <span className="rounded bg-[var(--accent-tint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                        Admin
                                      </span>
                                    ) : null}
                                  </div>
                                  {showSubPhone && member.phone ? (
                                    <p className="font-mono-num truncate text-[10px] text-[var(--ink-muted)]">
                                      {formatSubPhone(member.phone)}
                                    </p>
                                  ) : null}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
