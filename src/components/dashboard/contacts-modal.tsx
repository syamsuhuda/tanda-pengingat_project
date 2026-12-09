"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Pencil, Plus, Trash2, X } from "lucide-react";
import type { FriendContact } from "@/lib/types";

interface ContactsModalProps {
  open: boolean;
  contacts: FriendContact[];
  groups: string[];
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function ContactsModal({
  open,
  contacts,
  groups,
  onClose,
  onChanged,
}: ContactsModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [group, setGroup] = useState("Umum");
  const [searchQuery, setSearchQuery] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.group.toLowerCase().includes(q),
    );
  }, [contacts, searchQuery]);

  if (!open) {
    return null;
  }

  function resetForm() {
    setEditingId(null);
    setName("");
    setEmail("");
    setWhatsapp("");
    setGroup("Umum");
  }

  function startEdit(contact: FriendContact) {
    setEditingId(contact.id);
    setName(contact.name);
    setEmail(contact.email);
    setWhatsapp(contact.whatsapp ?? "");
    setGroup(contact.group);
    setFeedback(null);
    nameInputRef.current?.focus();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFeedback(null);

    try {
      const endpoint = editingId ? `/api/contacts/${editingId}` : "/api/contacts";
      const method = editingId ? "PATCH" : "POST";

      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          whatsapp: whatsapp.trim(),
          group: group.trim() || "Umum",
        }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menyimpan data kontak.",
        });
        return;
      }

      setFeedback({
        type: "success",
        text:
          body.message ??
          (editingId ? "Kontak udah diperbarui!" : "Kontak baru udah kesimpan!"),
      });
      resetForm();
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menyimpan kontak.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    setFeedback(null);

    try {
      const response = await fetch(`/api/contacts/${id}`, {
        method: "DELETE",
      });
      const body = (await response.json()) as { ok: boolean; message?: string };
      if (!response.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.message ?? "Gagal menghapus kontak.",
        });
        return;
      }

      if (editingId === id) {
        resetForm();
      }
      setConfirmDeleteId(null);
      setFeedback({
        type: "success",
        text: body.message ?? "Kontak udah dihapus.",
      });
      await onChanged();
    } catch {
      setFeedback({
        type: "error",
        text: "Koneksi gagal saat menghapus kontak.",
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="contacts-modal-title"
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
          <div>
            <h2
              id="contacts-modal-title"
              className="font-display text-lg font-extrabold text-[var(--ink-primary)]"
            >
              Kelola Kontak Undangan
            </h2>
            <p className="text-xs font-medium text-[var(--ink-secondary)]">
              Simpan kontak teman, keluarga, rekan kerja, atau komunitas per grup.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal kelola kontak"
            className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
          >
            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <div
          className="custom-scrollbar flex-1 space-y-5 overflow-y-auto overscroll-contain p-5"
          style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[var(--ink-primary)]">
                {editingId ? "Edit Kontak" : "Tambah Kontak Baru"}
              </h3>
              {editingId ? (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-bold text-[var(--hero-dark)] hover:underline"
                >
                  Batal Edit
                </button>
              ) : null}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="contact-name"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Nama
                </label>
                <input
                  ref={nameInputRef}
                  id="contact-name"
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Nama panggilan"
                  className="stationery-input mt-1 min-h-[44px] w-full px-3 text-base sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Email
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  maxLength={160}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="nama@email.com"
                  className="stationery-input mt-1 min-h-[44px] w-full px-3 text-base sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-whatsapp"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  WhatsApp <span className="font-medium text-[var(--ink-secondary)]">(Opsional)</span>
                </label>
                <input
                  id="contact-whatsapp"
                  type="tel"
                  inputMode="numeric"
                  maxLength={30}
                  value={whatsapp}
                  onChange={(event) => setWhatsapp(event.target.value)}
                  placeholder="08xxxxxxxxxx"
                  className="stationery-input font-mono-num mt-1 min-h-[44px] w-full px-3 text-base sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-group"
                  className="block text-xs font-bold text-[var(--ink-primary)]"
                >
                  Nama Grup
                </label>
                <input
                  id="contact-group"
                  type="text"
                  list="contact-group-suggestions"
                  required
                  maxLength={50}
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                  placeholder="Kantor, Kuliah, Umum"
                  className="stationery-input mt-1 min-h-[44px] w-full px-3 text-base sm:text-sm"
                />
                <datalist id="contact-group-suggestions">
                  {Array.from(
                    new Set(["Umum", "Teman", "Keluarga", "Rekan Kerja", "Komunitas", ...groups]),
                  ).map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="mt-3.5 flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="btn-hero inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-5 text-sm font-extrabold disabled:opacity-60"
              >
                <Plus className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                <span>
                  {submitting
                    ? "Menyimpan..."
                    : editingId
                      ? "Simpan Perubahan"
                      : "Tambah Kontak"}
                </span>
              </button>
            </div>
          </form>

          {feedback ? (
            <div
              role={feedback.type === "error" ? "alert" : "status"}
              className={`flex items-start gap-2 rounded-2xl border-2 border-[var(--border-ink)] px-3.5 py-2.5 text-sm font-bold ${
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
          ) : null}

          <div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-extrabold text-[var(--ink-primary)]">
                Daftar Tersimpan ({contacts.length})
              </h3>
              <div className="sm:w-64">
                <label htmlFor="contact-search" className="sr-only">
                  Cari kontak
                </label>
                <input
                  id="contact-search"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Cari nama, email, atau grup..."
                  className="stationery-input min-h-[44px] w-full px-3 text-base sm:min-h-[40px] sm:text-sm"
                />
              </div>
            </div>

            {filteredContacts.length === 0 ? (
              <div className="stationery-dashed-box mt-3 p-5 text-center text-sm font-medium text-[var(--ink-secondary)]">
                {contacts.length === 0
                  ? "Belum ada kontak tersimpan nih. Tambahin kontak pertamamu lewat form di atas yuk."
                  : "Nggak ada kontak yang cocok sama pencarianmu."}
              </div>
            ) : (
              <ul className="mt-3 divide-y-2 divide-[var(--border-ink)] overflow-hidden rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)]">
                {filteredContacts.map((contact) => (
                  <li
                    key={contact.id}
                    className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-[var(--ink-primary)]">{contact.name}</span>
                        <span className="rounded-full border border-[var(--border-ink)] bg-[var(--hero-soft)] px-2.5 py-0.5 text-[11px] font-bold text-[var(--hero-dark)]">
                          {contact.group}
                        </span>
                      </div>
                      <p className="truncate text-xs font-medium text-[var(--ink-secondary)]">{contact.email}</p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(contact)}
                        aria-label={`Edit ${contact.name}`}
                        className="btn-secondary inline-flex h-11 w-11 items-center justify-center rounded-full"
                      >
                        <Pencil className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                      </button>

                      {confirmDeleteId === contact.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === contact.id}
                            onClick={() => void handleDelete(contact.id)}
                            className="btn-danger-pill min-h-[44px] rounded-full px-3.5 text-xs font-extrabold disabled:opacity-50"
                          >
                            {deletingId === contact.id ? "Menghapus..." : "Hapus"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="btn-secondary min-h-[44px] rounded-full px-3 text-xs font-bold"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(contact.id)}
                          aria-label={`Hapus ${contact.name}`}
                          className="btn-danger-pill inline-flex h-11 w-11 items-center justify-center rounded-full"
                        >
                          <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
