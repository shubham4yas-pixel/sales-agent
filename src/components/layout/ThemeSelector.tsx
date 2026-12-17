"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme, type ThemePreference } from "@/lib/theme";

const OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export function ThemeSelector() {
  const { preference, hydrated, setTheme } = useTheme();

  return (
    <div
      role="group"
      aria-label="Theme preference"
      className="inline-flex items-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] p-0.5"
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const selected = hydrated && preference === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => setTheme(value)}
            aria-label={`Use ${label} theme`}
            aria-pressed={selected}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
              selected
                ? "bg-[var(--sa-surface)] text-[var(--sa-accent)] shadow-xs"
                : "text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
            }`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
