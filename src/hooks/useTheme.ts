import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";

const THEME_STORAGE_KEY = "translate_app.theme";

function getSystemTheme(): "light" | "dark" {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function subscribeSystemTheme(callback: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

export function readStoredThemePreference(): ThemePreference {
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  return "light";
}

export function resolveTheme(pref: ThemePreference): "light" | "dark" {
  return pref === "system" ? getSystemTheme() : pref;
}

export function applyInitialTheme(): void {
  if (typeof document === "undefined") return;
  const pref = readStoredThemePreference();
  document.documentElement.dataset.theme = resolveTheme(pref);
}

export function useTheme() {
  const [preference, setPreference] = useState<ThemePreference>(() => readStoredThemePreference());
  const systemTheme = useSyncExternalStore(
    subscribeSystemTheme,
    getSystemTheme,
    (): "light" | "dark" => "light",
  );

  const resolved: "light" | "dark" = preference === "system" ? systemTheme : preference;

  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      // Ignore storage write errors
    }
  }, [preference, resolved]);

  const cycleTheme = useCallback(() => {
    setPreference((curr) => (curr === "light" ? "dark" : curr === "dark" ? "system" : "light"));
  }, []);

  return { preference, resolved, setPreference, cycleTheme };
}
