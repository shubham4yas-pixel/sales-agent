export function PageSkeleton({ cards = 3, rows = 4 }: { cards?: number; rows?: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite">
      <div className="space-y-2 border-b border-[var(--sa-border)] pb-5">
        <div className="h-7 w-48 animate-pulse rounded-lg bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-4 w-80 max-w-full animate-pulse rounded-md bg-slate-200/60 dark:bg-slate-800/60" />
      </div>

      {cards > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: cards }).map((_, i) => (
            <div key={i} className="sa-card p-5">
              <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200/70 dark:bg-slate-800/70" />
              <div className="mt-3 h-7 w-16 animate-pulse rounded bg-slate-200/90 dark:bg-slate-800/90" />
            </div>
          ))}
        </div>
      ) : null}

      <div className="sa-card space-y-3 p-5">
        {Array.from({ length: rows }).map((_, i) => (
          <div
            key={i}
            className="h-10 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/50"
          />
        ))}
      </div>
    </div>
  );
}

export function ShellSkeleton() {
  return (
    <div className="flex min-h-dvh bg-[var(--sa-canvas)]" aria-busy="true">
      <aside
        style={{ backgroundImage: "var(--sa-sidebar-bg)" }}
        className="hidden w-64 shrink-0 border-r border-white/10 p-5 lg:block"
      >
        <div className="h-9 w-36 animate-pulse rounded-lg bg-white/10" />
        <div className="mt-8 space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-9 w-full animate-pulse rounded-xl bg-white/10" />
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between border-b border-[var(--sa-border)] bg-[var(--sa-surface)] px-6">
          <div className="h-5 w-48 animate-pulse rounded bg-slate-200/80 dark:bg-slate-800/80" />
          <div className="h-9 w-28 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800/70" />
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 p-6">
          <PageSkeleton />
        </main>
      </div>
    </div>
  );
}
