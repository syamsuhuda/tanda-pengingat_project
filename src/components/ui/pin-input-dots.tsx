"use client";

export function sanitizeNumericPin6(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

export function PinSixDotIndicator({ length }: { length: number }) {
  const clamped = Math.max(0, Math.min(length, 6));
  return (
    <div className="mt-3 flex items-center justify-center gap-2.5" aria-hidden="true">
      {Array.from({ length: 6 }, (_, idx) => {
        const filled = idx < clamped;
        return (
          <span
            key={idx}
            className={`h-3 w-3 rounded-full border-2 border-[var(--border-ink)] transition-transform duration-150 ${
              filled ? "scale-110 bg-[var(--hero)]" : "bg-[var(--bg-canvas)]"
            }`}
          />
        );
      })}
    </div>
  );
}
