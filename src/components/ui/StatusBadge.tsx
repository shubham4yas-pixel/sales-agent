import { AlertCircle, CheckCircle2, Clock, Info } from "lucide-react";

export type BadgeTone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_MAP: Record<
  BadgeTone,
  { wrapper: string; Icon: typeof CheckCircle2 }
> = {
  success: {
    wrapper:
      "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300",
    Icon: CheckCircle2,
  },
  warning: {
    wrapper:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    Icon: Clock,
  },
  danger: {
    wrapper:
      "border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    Icon: AlertCircle,
  },
  info: {
    wrapper:
      "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300",
    Icon: Info,
  },
  neutral: {
    wrapper:
      "border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-[var(--sa-ink-secondary)]",
    Icon: Info,
  },
};

export function StatusBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: BadgeTone;
}) {
  const { wrapper, Icon } = TONE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${wrapper}`}
    >
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
