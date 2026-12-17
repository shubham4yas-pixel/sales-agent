"use client";

import { useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "sales_agent_theme";

export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var s=window.localStorage.getItem(k);var p=(s==="light"||s==="dark"||s==="system")?s:"system";var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";r.dataset.themePreference=p;}catch(e){}})();`;

const listeners = new Set<() => void>();
let initialized = false;

interface ThemeSnapshot {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
}

const SERVER_SNAPSHOT: ThemeSnapshot = {
  preference: "system",
  resolvedTheme: "light",
};

let currentSnapshot: ThemeSnapshot = SERVER_SNAPSHOT;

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

function refreshSnapshot(notify = true) {
  const preference = readPreference();
  const resolvedTheme = resolveTheme(preference);
  applyTheme(preference, resolvedTheme);

  if (
    currentSnapshot.preference !== preference ||
    currentSnapshot.resolvedTheme !== resolvedTheme
  ) {
    currentSnapshot = { preference, resolvedTheme };
    if (notify) {
      listeners.forEach((listener) => listener());
    }
  }
}

function ensureInitialized() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  refreshSnapshot(false);

  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener?.("change", () => refreshSnapshot(true));
  window.addEventListener("storage", (event) => {
    if (event.key === THEME_STORAGE_KEY) {
      refreshSnapshot(true);
    }
  });
}

function subscribe(listener: () => void) {
  ensureInitialized();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => currentSnapshot,
    () => SERVER_SNAPSHOT,
  );

  function setTheme(preference: ThemePreference) {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      } catch {
        // Ignore restricted storage contexts.
      }
    }
    refreshSnapshot(true);
  }

  return {
    preference: snapshot.preference,
    resolvedTheme: snapshot.resolvedTheme,
    hydrated: typeof window !== "undefined",
    setTheme,
  };
}
