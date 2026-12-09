"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "accent" | "danger";
  busy?: boolean;
  extraContent?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Batal",
  tone = "accent",
  busy = false,
  extraContent,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  useEffect(() => {
    if (!open) return;
    cancelButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onCancelRef.current();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, busy]);

  if (!open) {
    return null;
  }

  const confirmStyle = tone === "danger" ? "btn-danger-pill" : "btn-hero";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:rounded-[24px]"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
          <h2
            id="confirm-dialog-title"
            className="font-display text-lg font-extrabold text-[var(--ink-primary)]"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Tutup dialog"
            className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)] disabled:opacity-50"
          >
            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <div
          className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-5"
          style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <p
            id="confirm-dialog-description"
            className="text-sm font-medium leading-relaxed text-[var(--ink-secondary)]"
          >
            {description}
          </p>

          {extraContent ? <div className="mt-4">{extraContent}</div> : null}

          <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="btn-secondary min-h-[44px] rounded-full px-5 text-sm font-bold disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className={`min-h-[44px] rounded-full px-5 text-sm font-extrabold disabled:opacity-60 ${confirmStyle}`}
            >
              {busy ? "Memproses..." : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
