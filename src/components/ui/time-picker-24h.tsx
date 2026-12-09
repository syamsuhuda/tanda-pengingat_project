"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, X } from "lucide-react";

interface TimePicker24hProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  stepMinutes?: 1 | 5 | 10 | 15 | 30;
  ariaLabel?: string;
  className?: string;
}

const HOURS_24 = Array.from({ length: 24 }, (_, idx) => String(idx).padStart(2, "0"));
const QUICK_MINUTE_CHIPS = ["00", "15", "30", "45"] as const;

function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function parseHmParts(raw: string): { hour: string; minute: string } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw.trim());
  if (!match || !match[1] || !match[2]) {
    return { hour: "09", minute: "00" };
  }
  return { hour: match[1], minute: match[2] };
}

function normalizeTypedHm(raw: string, fallback: string): string {
  const cleaned = raw.trim();
  if (!cleaned) {
    return fallback;
  }

  const colonMatch = /^(\d{1,2})\s*[:.]\s*(\d{1,2})$/.exec(cleaned);
  if (colonMatch && colonMatch[1] && colonMatch[2]) {
    const h = clampNumber(Number(colonMatch[1]), 0, 23);
    const m = clampNumber(Number(colonMatch[2]), 0, 59);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  const digits = cleaned.replace(/\D/g, "");
  if (digits.length === 4) {
    const h = clampNumber(Number(digits.slice(0, 2)), 0, 23);
    const m = clampNumber(Number(digits.slice(2, 4)), 0, 59);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  if (digits.length === 3) {
    const h = clampNumber(Number(digits.slice(0, 1)), 0, 23);
    const m = clampNumber(Number(digits.slice(1, 3)), 0, 59);
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  if (digits.length === 1 || digits.length === 2) {
    const h = clampNumber(Number(digits), 0, 23);
    return `${String(h).padStart(2, "0")}:00`;
  }

  return fallback;
}

export function TimePicker24h({
  id,
  value,
  onChange,
  disabled = false,
  stepMinutes = 1,
  ariaLabel = "Pilih waktu 24 jam WIB",
  className = "",
}: TimePicker24hProps) {
  const safeNormalized = useMemo(() => {
    const { hour, minute } = parseHmParts(value);
    return `${hour}:${minute}`;
  }, [value]);

  const [draftText, setDraftText] = useState(safeNormalized);
  const [isEditing, setIsEditing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isEditing) {
      setDraftText(safeNormalized);
    }
  }, [safeNormalized, isEditing]);

  useEffect(() => {
    if (!pickerOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPickerOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pickerOpen]);

  const { hour, minute } = parseHmParts(safeNormalized);

  const minuteOptions = useMemo(() => {
    const list: string[] = [];
    for (let m = 0; m < 60; m += stepMinutes) {
      list.push(String(m).padStart(2, "0"));
    }
    if (!list.includes(minute)) {
      list.push(minute);
      list.sort();
    }
    return list;
  }, [stepMinutes, minute]);

  function commitText(raw: string) {
    const next = normalizeTypedHm(raw, safeNormalized);
    setDraftText(next);
    setIsEditing(false);
    if (next !== safeNormalized) {
      onChange(next);
    }
  }

  function handleInputChange(raw: string) {
    setIsEditing(true);
    const filtered = raw.replace(/[^\d:]/g, "").slice(0, 5);
    const digitsOnly = filtered.replace(/:/g, "");

    if (!filtered.includes(":") && digitsOnly.length === 4) {
      const h = clampNumber(Number(digitsOnly.slice(0, 2)), 0, 23);
      const m = clampNumber(Number(digitsOnly.slice(2, 4)), 0, 59);
      const formatted = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      setDraftText(formatted);
      onChange(formatted);
      return;
    }

    setDraftText(filtered);
    if (/^([01]\d|2[0-3]):([0-5]\d)$/.test(filtered)) {
      onChange(filtered);
    }
  }

  function handleInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commitText(draftText);
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const delta = event.key === "ArrowUp" ? 1 : -1;
      const total = (Number(hour) * 60 + Number(minute) + delta + 1440) % 1440;
      const next = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
      setDraftText(next);
      onChange(next);
    }
  }

  return (
    <div ref={containerRef} className={`relative w-full min-w-0 ${className}`}>
      <div
        className={`inline-flex min-h-[46px] w-full min-w-0 items-center justify-between gap-1 rounded-[14px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] pl-3 pr-1 text-[var(--ink-primary)] transition-colors focus-within:border-[var(--hero)] ${
          disabled ? "opacity-55" : ""
        }`}
      >
        <input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          disabled={disabled}
          aria-label={`${ariaLabel} (format 24 jam HH:mm WIB)`}
          placeholder="09:00"
          value={draftText}
          onFocus={(event) => {
            setIsEditing(true);
            event.currentTarget.select();
          }}
          onChange={(event) => handleInputChange(event.target.value)}
          onBlur={() => commitText(draftText)}
          onKeyDown={handleInputKeyDown}
          className="font-mono-num min-h-[40px] w-full min-w-0 flex-1 bg-transparent py-1 text-base font-bold tracking-tight text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)] focus:outline-none disabled:cursor-not-allowed sm:text-sm"
        />

        <span className="font-mono-num shrink-0 rounded-full border border-[var(--border-ink)] bg-[var(--hero-tint)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--hero-dark)]">
          WIB
        </span>

        <button
          type="button"
          disabled={disabled}
          aria-label={`Buka pemilih jam & menit untuk ${ariaLabel}`}
          aria-expanded={pickerOpen}
          onClick={() => setPickerOpen((prev) => !prev)}
          className="tactile-squish inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-full text-[var(--ink-primary)] hover:bg-[var(--hero-tint)] disabled:cursor-not-allowed"
        >
          <Clock className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>

      {pickerOpen && !disabled ? (
        <div
          role="dialog"
          aria-label={`Pemilih waktu 24 jam: ${ariaLabel}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/65 p-0 sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:block sm:w-[290px] sm:bg-transparent sm:p-0"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setPickerOpen(false);
            }
          }}
        >
          <div className="w-full max-w-sm rounded-t-[24px] border-2 border-[var(--border-ink)] bg-[var(--surface-white)] p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:w-[290px] sm:rounded-[20px] sm:p-3.5">
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--border-ink)] pb-2.5">
              <div>
                <p className="text-xs font-extrabold text-[var(--ink-primary)]">Pilih Waktu (24 Jam)</p>
                <p className="font-mono-num text-sm font-extrabold text-[var(--hero)]">
                  {hour}:{minute} WIB
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup pemilih waktu"
                onClick={() => setPickerOpen(false)}
                className="tactile-squish inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
              >
                <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {QUICK_MINUTE_CHIPS.map((presetMin) => {
                const active = minute === presetMin;
                return (
                  <button
                    key={presetMin}
                    type="button"
                    onClick={() => {
                      const next = `${hour}:${presetMin}`;
                      setDraftText(next);
                      onChange(next);
                    }}
                    className={`tactile-squish font-mono-num min-h-[38px] flex-1 rounded-full border-2 px-2 text-xs font-bold ${
                      active
                        ? "border-[var(--border-ink)] bg-[var(--hero)] text-white"
                        : "border-[var(--border-ink)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
                    }`}
                  >
                    :{presetMin}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div>
                <p className="mb-1 text-[11px] font-bold text-[var(--ink-secondary)]">Jam (00-23)</p>
                <div className="custom-scrollbar max-h-48 space-y-1 overflow-y-auto overscroll-contain rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-1">
                  {HOURS_24.map((h) => {
                    const selected = h === hour;
                    return (
                      <button
                        key={h}
                        type="button"
                        onClick={() => {
                          const next = `${h}:${minute}`;
                          setDraftText(next);
                          onChange(next);
                        }}
                        className={`tactile-squish font-mono-num flex min-h-[38px] w-full items-center justify-center rounded-xl text-sm font-bold ${
                          selected
                            ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                            : "text-[var(--ink-primary)] hover:bg-[var(--hero-soft)]"
                        }`}
                      >
                        {h}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1 text-[11px] font-bold text-[var(--ink-secondary)]">Menit (00-59)</p>
                <div className="custom-scrollbar max-h-48 space-y-1 overflow-y-auto overscroll-contain rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--bg-canvas)] p-1">
                  {minuteOptions.map((m) => {
                    const selected = m === minute;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          const next = `${hour}:${m}`;
                          setDraftText(next);
                          onChange(next);
                        }}
                        className={`tactile-squish font-mono-num flex min-h-[38px] w-full items-center justify-center rounded-xl text-sm font-bold ${
                          selected
                            ? "border-2 border-[var(--border-ink)] bg-[var(--hero)] text-white"
                            : "text-[var(--ink-primary)] hover:bg-[var(--hero-soft)]"
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="btn-hero mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-full text-xs font-extrabold"
            >
              Selesai
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
