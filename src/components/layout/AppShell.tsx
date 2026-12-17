"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lock, LogOut, Menu, ShieldAlert, X } from "lucide-react";
import { signOutAction } from "@/app/actions/auth";
import type { LoadedAppContext } from "@/lib/data/context";
import { BrandLogo } from "./BrandMark";
import { ContextSelectors } from "./ContextSelectors";
import { APP_NAV_ITEMS } from "./navigation";
import { ThemeSelector } from "./ThemeSelector";

function Sidebar({
  context,
  onNavigate,
}: {
  context: LoadedAppContext;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  return (
    <div
      style={{ backgroundImage: "var(--sa-sidebar-bg)" }}
      className="flex h-full flex-col text-slate-200"
    >
      <div className="flex h-16 shrink-0 items-center border-b border-white/10 px-5">
        <Link href="/dashboard" onClick={onNavigate}>
          <BrandLogo variant="light" showSubtitle />
        </Link>
      </div>

      <div className="mx-3 mt-4 rounded-xl border border-indigo-400/20 bg-indigo-500/10 px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-indigo-200">
            Active Business
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/25 bg-emerald-400/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
            Scoped
          </span>
        </div>
        <p className="mt-1 truncate text-sm font-semibold text-white">
          {context.activeBusiness?.name ?? "None selected"}
        </p>
        <p className="mt-1 truncate text-[11px] text-slate-300/85">
          Campaign: {context.activeCampaign?.name ?? "No active campaign"}
        </p>
      </div>

      <nav
        aria-label="Primary navigation"
        className="flex-1 overflow-y-auto px-3 py-4"
      >
        <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Workspace
        </div>
        <ul className="space-y-1">
          {APP_NAV_ITEMS.map((item) => {
            const isActive =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "sa-btn-primary text-white shadow-sm"
                      : "text-slate-300 hover:bg-white/[0.08] hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="shrink-0 border-t border-white/10 p-3">
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-2">
          <ShieldAlert
            className="h-4 w-4 shrink-0 text-amber-300"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-amber-100">
              Manual Outreach Only
            </p>
            <p className="truncate text-[11px] text-amber-200/80">
              Standalone Private Workspace
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function AppShell({
  context,
  children,
}: {
  context: LoadedAppContext;
  children: ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mobileOpen && !dialog.open) dialog.showModal();
    if (!mobileOpen && dialog.open) dialog.close();
  }, [mobileOpen]);

  return (
    <div className="flex min-h-dvh bg-[var(--sa-canvas)] text-[var(--sa-ink)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-xl focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to content
      </a>

      <aside className="hidden w-64 shrink-0 border-r border-white/10 lg:sticky lg:top-0 lg:block lg:h-dvh">
        <Sidebar context={context} />
      </aside>

      <dialog
        ref={dialogRef}
        aria-label="Mobile navigation"
        onClose={() => setMobileOpen(false)}
        onClick={(e) => {
          if (e.target === dialogRef.current) setMobileOpen(false);
        }}
        className="m-0 h-dvh max-h-none w-72 max-w-[85dvw] bg-[#0d111d] p-0 text-white lg:hidden"
      >
        <div className="relative flex h-full flex-col">
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
            className="absolute top-3.5 right-3 z-10 inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
          <Sidebar context={context} onNavigate={() => setMobileOpen(false)} />
        </div>
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-[var(--sa-border)] bg-[var(--sa-surface)]/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[var(--sa-ink)]">
                SalesAgent Workspace
              </p>
              <p className="hidden truncate text-xs text-[var(--sa-muted)] sm:block">
                Independent Multi-Business Acquisition System
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <ThemeSelector />
            {context.adminUser?.email ? (
              <span className="hidden max-w-48 truncate rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--sa-ink-secondary)] md:inline-block">
                {context.adminUser.email}
              </span>
            ) : null}
            <form action={signOutAction}>
              <button
                type="submit"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)] hover:text-[var(--sa-ink)]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </div>
        </header>

        {context.access.ok && !context.schemaError ? (
          <ContextSelectors
            businesses={context.businesses}
            activeBusiness={context.activeBusiness}
            businessCampaigns={context.businessCampaigns}
            activeCampaign={context.activeCampaign}
          />
        ) : null}

        <main
          id="main-content"
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8"
        >
          {!context.access.ok ? (
            <div className="sa-card p-6">
              <h1 className="text-lg font-semibold text-rose-700 dark:text-rose-300">
                {context.access.reason === "schema_not_ready"
                  ? "Database Migration Required"
                  : "Administrator Authorization Required"}
              </h1>
              <p className="mt-2 text-sm text-[var(--sa-ink-secondary)]">
                {context.access.message}
              </p>
              <p className="mt-3 text-xs text-[var(--sa-muted)]">
                Review and run{" "}
                <code className="font-mono">
                  docs/migrations/001_sales_agent_standalone.sql
                </code>{" "}
                in your SalesAgent Supabase SQL Editor, insert your verified auth
                user into <code className="font-mono">public.sales_admins</code>
                , and configure <code className="font-mono">SALES_AGENT_ADMIN_EMAILS</code>.
              </p>
            </div>
          ) : context.schemaError ? (
            <div className="sa-card p-6">
              <h1 className="text-lg font-semibold text-amber-700 dark:text-amber-300">
                Schema Setup Needed
              </h1>
              <p className="mt-2 text-sm text-[var(--sa-ink-secondary)]">
                {context.schemaError}
              </p>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
