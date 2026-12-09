"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

const TANDA_THEME_STORAGE_KEY = "tanda-theme";
type TandaThemeMode = "light" | "dark";

function updateMetaThemeColor(mode: TandaThemeMode) {
  const color = mode === "dark" ? "#0B1120" : "#FAFBFD";
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas.forEach((meta) => meta.setAttribute("content", color));
  } else {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = color;
    document.head.appendChild(meta);
  }
}

function applyThemeToDocument(mode: TandaThemeMode) {
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
  updateMetaThemeColor(mode);
}

function readStoredTheme(): TandaThemeMode {
  try {
    const saved = window.localStorage.getItem(TANDA_THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      return saved;
    }
  } catch {
    // Abaikan jika localStorage dibatasi browser.
  }
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<TandaThemeMode>("light");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const current = readStoredTheme();
    applyThemeToDocument(current);
    setTheme(current);
    setMounted(true);

    function handleStorage(event: StorageEvent) {
      if (event.key !== TANDA_THEME_STORAGE_KEY) return;
      const next: TandaThemeMode = event.newValue === "dark" ? "dark" : "light";
      applyThemeToDocument(next);
      setTheme(next);
    }

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  function toggleTheme() {
    const current = readStoredTheme();
    const next: TandaThemeMode = current === "dark" ? "light" : "dark";
    applyThemeToDocument(next);
    setTheme(next);
    try {
      window.localStorage.setItem(TANDA_THEME_STORAGE_KEY, next);
    } catch {
      // Abaikan jika localStorage dibatasi browser.
    }
  }

  const label = mounted
    ? theme === "dark"
      ? "Ganti ke mode terang"
      : "Ganti ke mode gelap"
    : "Ubah mode terang atau gelap";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className="tactile-squish inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[var(--border-ink)] bg-[var(--surface-white)] text-[var(--ink-primary)] hover:bg-[var(--hero-tint)]"
    >
      {mounted && theme === "dark" ? (
        <Sun className="h-4 w-4 text-[#FCD34D]" strokeWidth={2} aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 text-[var(--hero-dark)]" strokeWidth={2} aria-hidden="true" />
      )}
    </button>
  );
}
