"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  Delete,
  Eye,
  EyeOff,
  Lock,
} from "lucide-react";
import {
  PinSixDotIndicator,
  sanitizeNumericPin6,
} from "@/components/ui/pin-input-dots";
import { StepUpPinFlow } from "@/components/ui/step-up-pin-flow";

type LoginViewMode = "login" | "forgot";

export function LoginForm() {
  const router = useRouter();
  const [viewMode, setViewMode] = useState<LoginViewMode>("login");

  const [pin, setPin] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function submitPin(rawPin: string) {
    const cleanPin = rawPin.trim();
    if (cleanPin.length < 4) {
      setErrorMessage("Masukkan PIN minimal 4 digit dulu ya.");
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: cleanPin }),
      });

      const body = (await response.json()) as { ok: boolean; message?: string };

      if (!response.ok || !body.ok) {
        setErrorMessage(body.message ?? "PIN belum cocok nih. Coba cek lagi ya.");
        setSubmitting(false);
        return;
      }

      router.replace("/");
      router.refresh();
    } catch {
      setErrorMessage("Koneksi lagi putus nih. Cek internet sebentar lalu coba lagi ya.");
      setSubmitting(false);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitPin(pin);
  }

  function appendDigit(digit: string) {
    if (submitting || pin.length >= 6) return;
    setPin((prev) => sanitizeNumericPin6(prev + digit));
    if (errorMessage) setErrorMessage(null);
  }

  function backspaceDigit() {
    if (submitting || pin.length === 0) return;
    setPin((prev) => prev.slice(0, -1));
    if (errorMessage) setErrorMessage(null);
  }

  if (viewMode === "forgot") {
    return (
      <div className="mt-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-extrabold text-[var(--ink-primary)]">
            Reset PIN Pemilik
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            Ikuti 3 langkah verifikasi OTP buat bikin PIN 6 digit baru.
          </p>
        </div>

        <StepUpPinFlow
          purpose="forgot_reset"
          onSuccess={(msg) => {
            setPin("");
            setErrorMessage(null);
            setSuccessMessage(msg);
            setViewMode("login");
          }}
          onCancel={() => {
            setViewMode("login");
            setErrorMessage(null);
          }}
        />
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
      {successMessage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-green-bg)] p-3.5 text-xs font-semibold leading-relaxed text-[var(--pastel-green-fg)]"
        >
          <Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      <div>
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="dashboard-pin"
            className="text-sm font-bold text-[var(--ink-primary)]"
          >
            PIN Akses (6 Digit)
          </label>
          <button
            type="button"
            onClick={() => setShowNumpad((prev) => !prev)}
            className="tactile-squish min-h-[38px] rounded-full border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] px-3 text-xs font-bold text-[var(--hero-dark)] hover:bg-[var(--hero-soft)]"
          >
            {showNumpad ? "Tutup Numpad" : "Numpad Layar"}
          </button>
        </div>

        <div className="relative mt-2">
          <input
            id="dashboard-pin"
            name="pin"
            type={showPin ? "text" : "password"}
            inputMode="numeric"
            autoComplete="current-password"
            maxLength={6}
            autoFocus
            value={pin}
            onChange={(event) => {
              setPin(sanitizeNumericPin6(event.target.value));
              if (errorMessage) setErrorMessage(null);
            }}
            placeholder="Ketik 6 digit PIN..."
            disabled={submitting}
            aria-invalid={errorMessage ? "true" : "false"}
            aria-describedby={errorMessage ? "pin-error-text" : "pin-help-text"}
            className="stationery-input font-mono-num min-h-[52px] w-full py-3 pr-14 pl-4 text-base font-bold tracking-widest placeholder:font-sans placeholder:font-medium placeholder:tracking-normal disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => setShowPin((prev) => !prev)}
            aria-label={showPin ? "Sembunyikan PIN" : "Tampilkan PIN"}
            className="tactile-squish absolute top-1/2 right-1.5 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full text-[var(--ink-secondary)] hover:bg-[var(--hero-tint)] hover:text-[var(--ink-primary)]"
          >
            {showPin ? (
              <EyeOff className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            )}
          </button>
        </div>

        <PinSixDotIndicator length={pin.length} />

        <p id="pin-help-text" className="mt-2.5 text-center text-xs text-[var(--ink-secondary)]">
          Sesi aktif 7 hari di perangkat ini. Batas salah PIN: 5 kali per 15 menit.
        </p>
      </div>

      {showNumpad ? (
        <div className="grid grid-cols-3 gap-2 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--hero-tint)] p-2.5">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={submitting || pin.length >= 6}
              onClick={() => appendDigit(digit)}
              className="tactile-squish font-mono-num min-h-[48px] rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-base font-extrabold text-[var(--ink-primary)] hover:bg-[var(--hero-soft)] disabled:opacity-50"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            disabled={submitting || pin.length === 0}
            onClick={() => setPin("")}
            className="btn-danger-pill min-h-[48px] rounded-xl text-xs font-bold disabled:opacity-40"
          >
            Hapus
          </button>
          <button
            type="button"
            disabled={submitting || pin.length >= 6}
            onClick={() => appendDigit("0")}
            className="tactile-squish font-mono-num min-h-[48px] rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-base font-extrabold text-[var(--ink-primary)] hover:bg-[var(--hero-soft)] disabled:opacity-50"
          >
            0
          </button>
          <button
            type="button"
            disabled={submitting || pin.length === 0}
            onClick={backspaceDigit}
            aria-label="Hapus satu digit"
            className="tactile-squish inline-flex min-h-[48px] items-center justify-center rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-soft)] disabled:opacity-40"
          >
            <Delete className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {errorMessage ? (
        <div
          id="pin-error-text"
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--pastel-red-bg)] p-3.5 text-sm font-semibold text-[var(--pastel-red-fg)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      <button
        type="submit"
        disabled={submitting}
        className="btn-hero inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-full px-5 text-sm font-extrabold disabled:opacity-60"
      >
        <Lock className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
        <span>{submitting ? "Mengecek PIN..." : "Masuk ke Dashboard"}</span>
      </button>

      <div className="text-center">
        <button
          type="button"
          onClick={() => {
            setViewMode("forgot");
            setErrorMessage(null);
            setSuccessMessage(null);
          }}
          className="tactile-squish min-h-[44px] rounded-full px-4 text-xs font-bold text-[var(--ink-secondary)] hover:bg-[var(--hero-tint)] hover:text-[var(--hero-dark)]"
        >
          Lupa PIN? Reset lewat OTP
        </button>
      </div>
    </form>
  );
}
