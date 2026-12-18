"use client";

import { useEffect, useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "sales_agent_theme";

export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var s=window.localStorage.getItem(k);var p=(s==="light"||s==="dark"||s==="system")?s:"system";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";r.dataset.themePreference=p;}catch(e){}})();`;

const listeners = new Set<() => void>();
let initialized = false;

export interface ThemeSnapshot {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  hydrated: boolean;
}

export const SERVER_THEME_SNAPSHOT: ThemeSnapshot = {
  preference: "system",
  resolvedTheme: "light",
  hydrated: false,
};

let currentSnapshot: ThemeSnapshot = SERVER_THEME_SNAPSHOT;

function readPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // Ignore restricted storage contexts.
  }
  return "system";
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "light" || preference === "dark") {
    return preference;
  }
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(preference: ThemePreference, resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  root.dataset.themePreference = preference;
}

function refreshSnapshot(notify = true, hydrated = currentSnapshot.hydrated) {
  const preference = readPreference();
  const resolvedTheme = resolveTheme(preference);
  applyTheme(preference, resolvedTheme);

  if (
    currentSnapshot.preference !== preference ||
    currentSnapshot.resolvedTheme !== resolvedTheme ||
    currentSnapshot.hydrated !== hydrated
  ) {
    currentSnapshot = { preference, resolvedTheme, hydrated };
    if (notify) {
      listeners.forEach((listener) => listener());
    }
  }
}

export function ensureThemeClientSynced() {
  if (typeof window === "undefined") return;

  if (!initialized) {
    initialized = true;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener?.("change", () => refreshSnapshot(true, true));
    window.addEventListener("storage", (event) => {
      if (event.key === THEME_STORAGE_KEY) {
        refreshSnapshot(true, true);
      }
    });
  }

  refreshSnapshot(true, true);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getThemeServerSnapshot(): ThemeSnapshot {
  return SERVER_THEME_SNAPSHOT;
}

export function getThemeClientSnapshot(): ThemeSnapshot {
  return currentSnapshot;
}

export function useTheme() {
  const snapshot = useSyncExternalStore(
    subscribe,
    getThemeClientSnapshot,
    getThemeServerSnapshot,
  );

  useEffect(() => {
    ensureThemeClientSynced();
  }, []);

  function setTheme(preference: ThemePreference) {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      } catch {
        // Ignore restricted storage contexts.
      }
    }
    refreshSnapshot(true, true);
  }

  return {
    preference: snapshot.preference,
    resolvedTheme: snapshot.resolvedTheme,
    hydrated: snapshot.hydrated,
    setTheme,
  };
}
