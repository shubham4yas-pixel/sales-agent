export function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <span
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-xl border border-indigo-400/25 bg-[#121933] shadow-xs"
      aria-hidden="true"
    >
      <svg
        width={Math.round(size * 0.68)}
        height={Math.round(size * 0.68)}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle
          cx="14"
          cy="14"
          r="9.5"
          stroke="#818CF8"
          strokeWidth="2.4"
          strokeDasharray="44 16"
        />
        <circle cx="14" cy="14" r="4.5" stroke="#38BDF8" strokeWidth="2.4" />
        <circle cx="14" cy="14" r="1.75" fill="#FFFFFF" />
      </svg>
    </span>
  );
}

export function BrandLogo({
  variant = "dark",
  showSubtitle = false,
}: {
  variant?: "dark" | "light";
  showSubtitle?: boolean;
}) {
  const titleColor =
    variant === "light" ? "text-white" : "text-[var(--sa-ink)]";
  const accentColor =
    variant === "light"
      ? "text-indigo-300"
      : "text-indigo-600 dark:text-indigo-400";
  const subtitleColor =
    variant === "light" ? "text-slate-300/80" : "text-[var(--sa-muted)]";

  return (
    <div className="flex items-center gap-2.5">
      <BrandMark size={34} />
      <div className="min-w-0 leading-tight">
        <div
          className={`text-[15px] font-semibold tracking-[-0.025em] ${titleColor}`}
        >
          Sales<span className={accentColor}>Agent</span>
        </div>
        {showSubtitle ? (
          <div className={`text-[11px] font-medium ${subtitleColor}`}>
            Multi-Business Acquisition
          </div>
        ) : null}
      </div>
    </div>
  );
}
