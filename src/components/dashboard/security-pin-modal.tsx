"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, X } from "lucide-react";
import { StepUpPinFlow } from "@/components/ui/step-up-pin-flow";

interface SecurityPinModalProps {
  open: boolean;
  onClose: () => void;
  onPinUpdated: () => Promise<void>;
}

export function SecurityPinModal({
  open,
  onClose,
  onPinUpdated,
}: SecurityPinModalProps) {
  const [flowStep, setFlowStep] = useState<1 | 2 | 3>(1);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const requestClose = useCallback(() => {
    if (flowStep > 1 && !confirmCloseOpen) {
      setConfirmCloseOpen(true);
      return;
    }
    setConfirmCloseOpen(false);
    setFlowStep(1);
    onClose();
  }, [flowStep, confirmCloseOpen, onClose]);

  useEffect(() => {
    if (!open) {
      setConfirmCloseOpen(false);
      setFlowStep(1);
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        requestClose();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, requestClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="security-pin-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:items-center sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          requestClose();
        }
      }}
    >
      <div className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] sm:max-w-md sm:rounded-[24px]">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b-2 border-[var(--border-ink)] bg-[var(--surface-white)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-soft)] text-[var(--hero-dark)]">
              <KeyRound className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </div>
            <div>
              <h2
                id="security-pin-modal-title"
                className="font-display text-lg font-extrabold text-[var(--ink-primary)]"
              >
                Keamanan &amp; Ubah PIN
              </h2>
              <p className="text-xs font-medium text-[var(--ink-secondary)]">
                Verifikasi OTP email pemilik sebelum ganti PIN 6 digit.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Tutup modal keamanan PIN"
            onClick={requestClose}
            className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
          >
            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>

        <div
          className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-5"
          style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))" }}
        >
          {confirmCloseOpen ? (
            <div
              role="alertdialog"
              aria-label="Konfirmasi tutup verifikasi PIN"
              className="mb-4 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-amber-bg)] p-3.5 text-xs font-bold text-[var(--pastel-amber-fg)]"
            >
              <p>
                Verifikasi OTP/PIN masih jalan nih. Yakin mau tutup sekarang?
              </p>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmCloseOpen(false)}
                  className="btn-secondary inline-flex min-h-[42px] flex-1 items-center justify-center rounded-full px-3 font-bold"
                >
                  Lanjutkan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCloseOpen(false);
                    setFlowStep(1);
                    onClose();
                  }}
                  className="btn-danger-pill inline-flex min-h-[42px] items-center justify-center rounded-full px-4 font-extrabold"
                >
                  Tutup
                </button>
              </div>
            </div>
          ) : null}

          <StepUpPinFlow
            purpose="change_pin"
            onStepChange={setFlowStep}
            onSuccess={async () => {
              await onPinUpdated();
              setFlowStep(1);
            }}
          />
        </div>
      </div>
    </div>
  );
}
