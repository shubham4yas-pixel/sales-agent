"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Mail, RefreshCw, Send, ShieldAlert, Unlink } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { SafeGmailConnectionStatus } from "@/lib/outreach/gmail/store";

interface SelfTestResult {
  ok: boolean;
  subject: string;
  recipient: string;
  sender: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  signatureApplied?: boolean;
  signatureStatus?: string;
  testedAt: string;
  auditRecorded?: "agent_logs" | "server_log";
  message: string;
}

interface SignatureCheckResult {
  ok: boolean;
  gmailAddress?: string;
  displayName?: string | null;
  configured?: boolean;
  hasHtmlFormatting?: boolean;
  plainTextPreview?: string | null;
  error?: string;
}

interface DiagnosticResult {
  ok: boolean;
  checkedAt: string;
  gmailAddress: string | null;
  storedHistoryId: string | null;
  currentProfileHistoryId: string | null;
  historyApiStatus: string;
  historyAddedMessageCount: number;
  testThreadId: string | null;
  threadLookupStatus: string;
  totalMessagesInThread: number;
  inboundRepliesDetected: boolean;
  replies: Array<{
    gmailMessageId: string;
    from: string;
    subject: string | null;
    receivedAt: string | null;
    snippet: string;
  }>;
  message: string;
}

const CALLBACK_MESSAGES: Record<string, { text: string; isError: boolean }> = {
  connected: { text: "Gmail connected successfully via Google OAuth 2.0.", isError: false },
  access_denied: { text: "Google OAuth consent was cancelled.", isError: true },
  wrong_account: {
    text: "Rejected: the selected Google account does not match SALES_AGENT_GMAIL_ALLOWED_EMAIL.",
    isError: true,
  },
  missing_scopes: {
    text: "Rejected: both gmail.send and gmail.readonly scopes must be granted.",
    isError: true,
  },
  invalid_state: {
    text: "Security check failed (expired or invalid OAuth state). Please try connecting again.",
    isError: true,
  },
  oauth_unconfigured: {
    text: "Add SALES_AGENT_GOOGLE_CLIENT_ID, SALES_AGENT_GOOGLE_CLIENT_SECRET, and NEXT_PUBLIC_SITE_URL first.",
    isError: true,
  },
  encryption_unconfigured: {
    text: "Add SALES_AGENT_TOKEN_ENCRYPTION_KEY (32+ chars; e.g. openssl rand -hex 32) before connecting.",
    isError: true,
  },
  migration_required: {
    text: "Run docs/migrations/004_gmail_integration.sql in the SalesAgent Supabase SQL Editor first.",
    isError: true,
  },
  token_exchange_failed: { text: "Google token exchange failed. Verify redirect URI and client secret.", isError: true },
  profile_failed: { text: "Connected token could not read Gmail profile. Check Gmail API is enabled.", isError: true },
  save_failed: { text: "Unable to save encrypted Gmail connection.", isError: true },
  missing_code: { text: "Google callback did not include an authorization code.", isError: true },
  invalid_business: { text: "Invalid business selection.", isError: true },
  oauth_error: { text: "Google returned an OAuth error. Verify test-user access in Google Cloud.", isError: true },
  unauthorized: { text: "Administrator session required to connect Gmail.", isError: true },
};

export function GmailConnectionCard({
  businessId,
  businessName,
  adminEmail,
  initialStatus,
  resendConfigured,
  callbackCode,
}: {
  businessId: string | null;
  businessName: string | null;
  adminEmail?: string | null;
  initialStatus: SafeGmailConnectionStatus;
  resendConfigured: boolean;
  callbackCode?: string | null;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<SafeGmailConnectionStatus>(initialStatus);
  const banner = callbackCode ? CALLBACK_MESSAGES[callbackCode] ?? null : null;
  const [feedback, setFeedback] = useState<string | null>(banner && !banner.isError ? banner.text : null);
  const [error, setError] = useState<string | null>(banner && banner.isError ? banner.text : null);
  const [testRecipient, setTestRecipient] = useState(adminEmail ?? "");
  const [testConfirmed, setTestConfirmed] = useState(false);
  const [testResult, setTestResult] = useState<SelfTestResult | null>(null);
  const [signatureInfo, setSignatureInfo] = useState<SignatureCheckResult | null>(null);
  const [diagnosticThreadId, setDiagnosticThreadId] = useState("");
  const [diagnosticResult, setDiagnosticResult] = useState<DiagnosticResult | null>(null);
  const [isPending, startTransition] = useTransition();

  const canConnect =
    Boolean(businessId) &&
    status.oauthConfigured &&
    status.encryptionConfigured &&
    status.schemaReady;

  async function refreshStatus() {
    if (!businessId) return;
    const res = await fetch(
      `/api/integrations/gmail/status?businessId=${encodeURIComponent(businessId)}`,
      { cache: "no-store" },
    );
    if (res.ok) {
      const json = (await res.json()) as { ok: boolean; status?: SafeGmailConnectionStatus };
      if (json.ok && json.status) setStatus(json.status);
    }
  }

  function handleDisconnect() {
    if (!businessId) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await fetch("/api/integrations/gmail/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId }),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (json.ok) {
        setFeedback(json.message ?? "Gmail disconnected.");
        await refreshStatus();
        router.refresh();
      } else {
        setError(json.message ?? "Failed to disconnect Gmail.");
      }
    });
  }

  function handleSyncReplies() {
    if (!businessId) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await fetch("/api/integrations/gmail/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId }),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (json.ok) {
        setFeedback(json.message ?? "Reply sync complete.");
        await refreshStatus();
        router.refresh();
      } else {
        setError(json.message ?? "Reply sync failed.");
      }
    });
  }

  function handleSetDefault(defaultProvider: "gmail" | "resend") {
    if (!businessId) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      const res = await fetch("/api/integrations/gmail/default", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId, defaultProvider }),
      });
      const json = (await res.json()) as { ok: boolean; message?: string };
      if (json.ok) {
        setFeedback(json.message ?? "Default sender updated.");
        await refreshStatus();
        router.refresh();
      } else {
        setError(json.message ?? "Unable to update default sender.");
      }
    });
  }

  function handleSendSelfTest() {
    if (!businessId || !testConfirmed || !testRecipient.trim()) return;
    setError(null);
    setFeedback(null);
    setTestResult(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/integrations/gmail/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            recipientEmail: testRecipient.trim(),
            confirmed: true,
          }),
        });
        const json = (await res.json()) as SelfTestResult & { error?: string };
        if (res.ok && json.ok) {
          setTestResult(json);
          setFeedback(json.message);
          setTestConfirmed(false);
          if (json.gmailThreadId) setDiagnosticThreadId(json.gmailThreadId);
        } else {
          setTestResult(json.subject ? json : null);
          setError(json.message || json.error || "Gmail self-test failed.");
        }
      } catch {
        setError("Network error while sending Gmail self-test email.");
      }
    });
  }

  function handleCheckSignature() {
    if (!businessId) return;
    setError(null);
    setFeedback(null);
    startTransition(async () => {
      try {
        const res = await fetch(
          `/api/integrations/gmail/signature?businessId=${encodeURIComponent(businessId)}`,
          { cache: "no-store" },
        );
        const json = (await res.json()) as SignatureCheckResult;
        setSignatureInfo(json);
        if (!res.ok || !json.ok) {
          setError(json.error ?? "Unable to check Gmail signature.");
        }
      } catch {
        setError("Network error while checking Gmail signature.");
      }
    });
  }

  function handleRunSyncDiagnostic() {
    if (!businessId) return;
    setError(null);
    setFeedback(null);
    setDiagnosticResult(null);
    startTransition(async () => {
      try {
        const res = await fetch("/api/integrations/gmail/sync-diagnostic", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId,
            testThreadId: diagnosticThreadId.trim() || null,
          }),
        });
        const json = (await res.json()) as DiagnosticResult & { error?: string };
        setDiagnosticResult(json.checkedAt ? json : null);
        if (res.ok && json.ok) {
          setFeedback(json.message);
        } else {
          setError(json.message || json.error || "Reply-sync diagnostic failed.");
        }
      } catch {
        setError("Network error while running reply-sync diagnostic.");
      }
    });
  }

  return (
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)] text-indigo-600 dark:text-indigo-400">
            <Mail className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[var(--sa-ink)]">
              Gmail API Connection (OAuth 2.0)
            </h2>
            <p className="mt-0.5 text-xs text-[var(--sa-muted)]">
              Send approved outreach &amp; track replies for{" "}
              <strong>{businessName ?? "your active business"}</strong> using minimal scopes (
              <code className="font-mono">gmail.send</code>,{" "}
              <code className="font-mono">gmail.readonly</code>). Tokens are encrypted server-side with AES-256-GCM.
            </p>
          </div>
        </div>
        <StatusBadge
          label={
            status.connected
              ? "Connected"
              : status.status === "revoked"
                ? "Re-auth Required"
                : status.status === "error"
                  ? "Error"
                  : status.status === "disconnected"
                    ? "Disconnected"
                    : "Not Connected"
          }
          tone={
            status.connected
              ? "success"
              : status.status === "revoked" || status.status === "error"
                ? "danger"
                : "warning"
          }
        />
      </div>

      <dl className="grid gap-2.5 text-xs sm:grid-cols-2">
        <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/50 p-3">
          <dt className="text-[var(--sa-muted)]">Connected Gmail Address</dt>
          <dd className="mt-0.5 font-mono font-semibold text-[var(--sa-ink)]">
            {status.gmailAddress ?? "None connected"}
          </dd>
          {status.allowedEmail ? (
            <p className="mt-1 text-[10px] text-[var(--sa-muted)]">
              Allowed account: {status.allowedEmail}
            </p>
          ) : null}
        </div>
        <div className="rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/50 p-3">
          <dt className="text-[var(--sa-muted)]">Last Successful Connection</dt>
          <dd className="mt-0.5 font-mono text-[var(--sa-ink)]">
            {status.lastConnectedAt
              ? new Date(status.lastConnectedAt).toLocaleString()
              : "Never"}
          </dd>
          <p className="mt-1 text-[10px] text-[var(--sa-muted)]">
            Last reply sync:{" "}
            {status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : "Never"}
          </p>
        </div>
      </dl>

      <div className="grid gap-2 text-xs sm:grid-cols-3">
        <div className="flex items-center justify-between rounded-lg border border-[var(--sa-border)] px-3 py-2">
          <span className="text-[var(--sa-muted)]">Google OAuth env</span>
          <StatusBadge
            label={status.oauthConfigured ? "Ready" : "Missing"}
            tone={status.oauthConfigured ? "success" : "warning"}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border border-[var(--sa-border)] px-3 py-2">
          <span className="text-[var(--sa-muted)]">Token Encryption</span>
          <StatusBadge
            label={status.encryptionConfigured ? "AES-256-GCM" : "Key Missing"}
            tone={status.encryptionConfigured ? "success" : "warning"}
          />
        </div>
        <div className="flex items-center justify-between rounded-lg border border-[var(--sa-border)] px-3 py-2">
          <span className="text-[var(--sa-muted)]">Migration 004</span>
          <StatusBadge
            label={status.schemaReady ? "Applied" : "SQL Pending"}
            tone={status.schemaReady ? "success" : "warning"}
          />
        </div>
      </div>

      {status.connected ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 px-3.5 py-2.5 text-xs">
          <span className="text-[var(--sa-muted)]">Default email sender:</span>
          <button
            type="button"
            disabled={isPending}
            onClick={() => handleSetDefault("gmail")}
            className={`rounded-lg px-2.5 py-1 font-medium ${
              status.isDefaultSender
                ? "bg-indigo-600 text-white"
                : "border border-[var(--sa-border)] text-[var(--sa-ink-secondary)]"
            }`}
          >
            Gmail ({status.gmailAddress})
          </button>
          <button
            type="button"
            disabled={isPending || !resendConfigured}
            onClick={() => handleSetDefault("resend")}
            className={`rounded-lg px-2.5 py-1 font-medium disabled:opacity-50 ${
              !status.isDefaultSender && resendConfigured
                ? "bg-indigo-600 text-white"
                : "border border-[var(--sa-border)] text-[var(--sa-ink-secondary)]"
            }`}
          >
            Resend {!resendConfigured ? "(not configured)" : ""}
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {canConnect ? (
          <a
            href={`/api/integrations/gmail/connect?businessId=${encodeURIComponent(businessId!)}`}
            className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Mail className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{status.connected ? "Reconnect Gmail" : "Connect Gmail Account"}</span>
          </a>
        ) : (
          <span className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            Configure Google OAuth env vars, encryption key, and run migration 004 to enable Connect. See{" "}
            <code className="font-mono">docs/GMAIL_SETUP.md</code>.
          </span>
        )}

        {status.connected ? (
          <>
            <button
              type="button"
              disabled={isPending}
              onClick={handleSyncReplies}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sync Replies Now</span>
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 px-3.5 py-2 text-xs font-medium text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 dark:text-rose-300"
            >
              <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </>
        ) : null}
      </div>

      {status.connected ? (
        <div className="space-y-3 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-[var(--sa-ink)]">Gmail Signature (Read-Only)</h3>
              <p className="mt-0.5 text-[var(--sa-muted)]">
                Automatically fetched via the existing <code className="font-mono">gmail.readonly</code> scope and appended to outgoing emails and follow-ups (preserving HTML + plain text and avoiding duplicates). Never modifies Gmail settings.
              </p>
            </div>
            <button
              type="button"
              disabled={isPending}
              onClick={handleCheckSignature}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Check Signature</span>
            </button>
          </div>
          {signatureInfo ? (
            <div className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] p-3">
              {signatureInfo.ok && signatureInfo.configured ? (
                <>
                  <p className="font-medium text-emerald-700 dark:text-emerald-400">
                    Signature found ({signatureInfo.hasHtmlFormatting ? "HTML + plain text" : "plain text"})
                    {signatureInfo.displayName ? ` · From name: ${signatureInfo.displayName}` : ""}
                  </p>
                  {signatureInfo.plainTextPreview ? (
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-[11px] text-[var(--sa-ink-secondary)]">
                      {signatureInfo.plainTextPreview}
                    </pre>
                  ) : null}
                </>
              ) : signatureInfo.ok ? (
                <p className="text-[var(--sa-muted)]">
                  No signature is currently configured in Gmail settings for {signatureInfo.gmailAddress}.
                </p>
              ) : (
                <p className="text-rose-600 dark:text-rose-300">{signatureInfo.error}</p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {status.connected ? (
        <div className="space-y-3 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-4 text-xs">
          <div>
            <h3 className="font-semibold text-[var(--sa-ink)]">Gmail Self-Test</h3>
            <p className="mt-0.5 text-[var(--sa-muted)]">
              Send a clearly labelled test email with subject{" "}
              <code className="font-mono">SalesAgent Gmail Integration Test</code> to your own inbox.
              Does not read or modify any prospect, campaign, outreach draft, or outreach event.
            </p>
          </div>
          <label className="block text-[var(--sa-muted)]">
            Recipient email address
            <input
              type="email"
              value={testRecipient}
              onChange={(e) => {
                setTestRecipient(e.target.value);
                setTestConfirmed(false);
              }}
              placeholder="you@example.com"
              className="mt-1 w-full rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 text-xs text-[var(--sa-ink)] sm:max-w-sm"
            />
          </label>
          <label className="flex items-start gap-2 text-[var(--sa-ink-secondary)]">
            <input
              type="checkbox"
              checked={testConfirmed}
              onChange={(e) => setTestConfirmed(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5"
            />
            <span>
              I confirm sending one test email from{" "}
              <strong className="font-mono">{status.gmailAddress}</strong> to{" "}
              <strong className="font-mono">{testRecipient.trim() || "the entered address"}</strong>.
            </span>
          </label>
          <button
            type="button"
            disabled={isPending || !testConfirmed || !testRecipient.trim()}
            onClick={handleSendSelfTest}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Send Test Email</span>
          </button>
          {testResult ? (
            <div
              className={`rounded-lg border px-3 py-2 font-mono text-[11px] ${
                testResult.ok
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              }`}
            >
              <div>Status: {testResult.ok ? "SENT" : "FAILED"}</div>
              <div>Subject: {testResult.subject}</div>
              <div>
                From: {testResult.sender ?? "n/a"} → To: {testResult.recipient}
              </div>
              {testResult.gmailMessageId ? (
                <div>
                  Gmail msg: {testResult.gmailMessageId} · thread: {testResult.gmailThreadId}
                </div>
              ) : null}
              {testResult.ok ? (
                <div>
                  Signature: {testResult.signatureApplied ? "Applied (Gmail HTML + plain text)" : testResult.signatureStatus ?? "not applied"}
                </div>
              ) : null}
              <div>
                At: {new Date(testResult.testedAt).toLocaleString()} · Recorded in:{" "}
                {testResult.auditRecorded === "agent_logs" ? "sales_agent_logs" : "server log"} (no prospect event)
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {status.connected ? (
        <div className="space-y-3 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/40 p-4 text-xs">
          <div>
            <h3 className="font-semibold text-[var(--sa-ink)]">Reply-Sync Diagnostic (Isolated &amp; Read-Only)</h3>
            <p className="mt-0.5 text-[var(--sa-muted)]">
              Verifies Gmail History API access and optionally inspects a specific test thread for inbound replies without reading or modifying any prospect, campaign, outreach draft, activity, or follow-up record.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={diagnosticThreadId}
              onChange={(e) => setDiagnosticThreadId(e.target.value)}
              placeholder="Optional Gmail test thread ID (auto-filled after self-test)"
              className="flex-1 rounded-lg border border-[var(--sa-border)] bg-[var(--sa-canvas)] px-3 py-2 font-mono text-xs text-[var(--sa-ink)]"
            />
            <button
              type="button"
              disabled={isPending}
              onClick={handleRunSyncDiagnostic}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Reply-Sync Diagnostic</span>
            </button>
          </div>
          {diagnosticResult ? (
            <div
              className={`space-y-1.5 rounded-lg border px-3 py-2.5 font-mono text-[11px] ${
                diagnosticResult.ok
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              }`}
            >
              <div>
                History API: {diagnosticResult.historyApiStatus.toUpperCase()} (added:{" "}
                {diagnosticResult.historyAddedMessageCount}) · stored historyId:{" "}
                {diagnosticResult.storedHistoryId ?? "none"} · current:{" "}
                {diagnosticResult.currentProfileHistoryId ?? "n/a"}
              </div>
              {diagnosticResult.testThreadId ? (
                <div>
                  Thread {diagnosticResult.testThreadId}: {diagnosticResult.threadLookupStatus} ·
                  messages: {diagnosticResult.totalMessagesInThread} · inbound reply detected:{" "}
                  {diagnosticResult.inboundRepliesDetected ? "YES" : "NO"}
                </div>
              ) : null}
              {diagnosticResult.replies.map((r) => (
                <div key={r.gmailMessageId} className="rounded border border-emerald-500/20 bg-[var(--sa-canvas)] p-2 text-[var(--sa-ink-secondary)]">
                  <div>From: {r.from} · {r.subject ?? "(no subject)"}</div>
                  <div className="mt-0.5 font-sans">“{r.snippet}”</div>
                </div>
              ))}
              <div className="font-sans text-[10px] opacity-90">
                Side effects: none (read-only diagnostic).
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {status.lastError || status.lastSyncError ? (
        <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {status.lastError || status.lastSyncError}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </Card>
  );
}
