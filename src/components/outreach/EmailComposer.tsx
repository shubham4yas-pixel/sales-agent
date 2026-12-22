"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  History,
  Loader2,
  Mail,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { saveDraftEditsAction } from "@/app/actions/outreach";
import { prepareDraftsAction } from "@/app/actions/research";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  hasTrailingEmailSignOff,
  stripTrailingEmailSignOff,
} from "@/lib/outreach/email-format";
import {
  plainTextToEmailHtml,
  sanitizeEmailHtml,
  stripTrailingSignOffFromHtml,
} from "@/lib/outreach/rich-text";
import type { EmailTrackingSummary } from "@/lib/outreach/tracking-summary";
import { RichTextEmailEditor } from "./RichTextEmailEditor";

export interface ComposerDraftInput {
  id: string;
  businessId: string;
  campaignId: string;
  prospectId: string;
  prospectName: string;
  channel: string;
  approach: string;
  subject: string | null;
  body: string;
  bodyHtml?: string | null;
  status: string;
  verifiedDetailReferenced?: string | null;
  recipientEmail: string | null;
  recipientEmailVerified?: boolean;
  savedCc?: string[];
  savedBcc?: string[];
  originalSubject?: string | null;
  originalBody?: string | null;
  originalBodyHtml?: string | null;
  profileUrl?: string | null;
  suppressed?: boolean;
  tracking?: EmailTrackingSummary | null;
}

export function EmailComposer({
  draft,
  gmailConnected,
  gmailAddress,
  resendConfigured,
  defaultEmailProvider,
  senderBusinessName = "ClientWeb",
  onDirtyChange,
  onSentSuccess,
  nextProspectLabel,
  onGoNextProspect,
}: {
  draft: ComposerDraftInput;
  gmailConnected: boolean;
  gmailAddress: string | null;
  resendConfigured: boolean;
  defaultEmailProvider: "gmail" | "resend";
  senderBusinessName?: string;
  onDirtyChange?: (dirty: boolean) => void;
  onSentSuccess?: (result: { message: string; gmailThreadId?: string | null }) => void;
  nextProspectLabel?: string | null;
  onGoNextProspect?: () => void;
}) {
  const router = useRouter();
  const isEmail = draft.channel === "email";
  const isSent = draft.status === "copied";

  const [to, setTo] = useState(draft.recipientEmail ?? "");
  const [cc, setCc] = useState((draft.savedCc ?? []).join(", "));
  const [bcc, setBcc] = useState((draft.savedBcc ?? []).join(", "));
  const [showCc, setShowCc] = useState((draft.savedCc ?? []).length > 0);
  const [showBcc, setShowBcc] = useState((draft.savedBcc ?? []).length > 0);
  const initialBodyHtml = isEmail
    ? sanitizeEmailHtml(draft.bodyHtml?.trim() ? draft.bodyHtml : plainTextToEmailHtml(draft.body))
    : "";

  const [subject, setSubject] = useState(draft.subject ?? "");
  const [body, setBody] = useState(draft.body);
  const [bodyHtml, setBodyHtml] = useState(initialBodyHtml);
  const [editorResetSeq, setEditorResetSeq] = useState(0);
  const [emailProvider, setEmailProvider] = useState<"gmail" | "resend">(defaultEmailProvider);

  const [savedSnapshot, setSavedSnapshot] = useState({
    to: draft.recipientEmail ?? "",
    cc: (draft.savedCc ?? []).join(", "),
    bcc: (draft.savedBcc ?? []).join(", "),
    subject: draft.subject ?? "",
    body: draft.body,
    bodyHtml: initialBodyHtml,
  });

  const [originalSnapshot, setOriginalSnapshot] = useState<{
    subject: string;
    body: string;
    bodyHtml: string;
  } | null>(
    draft.originalBody
      ? {
          subject: draft.originalSubject ?? draft.subject ?? "",
          body: draft.originalBody,
          bodyHtml: isEmail
            ? sanitizeEmailHtml(
                draft.originalBodyHtml?.trim()
                  ? draft.originalBodyHtml
                  : plainTextToEmailHtml(draft.originalBody),
              )
            : "",
        }
      : null,
  );
  const [viewMode, setViewMode] = useState<"edited" | "original">("edited");

  const [showRegen, setShowRegen] = useState(false);
  const [regenInstruction, setRegenInstruction] = useState("");

  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [sentResultMessage, setSentResultMessage] = useState<string | null>(null);
  const [localStatus, setLocalStatus] = useState(draft.status);
  const [isPending, startTransition] = useTransition();

  const isDirty = useMemo(() => {
    return (
      to !== savedSnapshot.to ||
      cc !== savedSnapshot.cc ||
      bcc !== savedSnapshot.bcc ||
      subject !== savedSnapshot.subject ||
      body !== savedSnapshot.body ||
      (isEmail && bodyHtml !== savedSnapshot.bodyHtml)
    );
  }, [to, cc, bcc, subject, body, bodyHtml, isEmail, savedSnapshot]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // Browser navigation / tab-close warning when unsaved edits exist
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const hasTrailingSignOff = useMemo(
    () => isEmail && hasTrailingEmailSignOff(body, senderBusinessName),
    [isEmail, body, senderBusinessName],
  );

  const wordCount = useMemo(() => {
    const t = body.trim();
    return t ? t.split(/\s+/).length : 0;
  }, [body]);

  const selectedProviderReady =
    emailProvider === "gmail" ? gmailConnected : resendConfigured;

  function ensureOriginalCaptured() {
    if (!originalSnapshot) {
      setOriginalSnapshot({
        subject: savedSnapshot.subject,
        body: savedSnapshot.body,
        bodyHtml: savedSnapshot.bodyHtml,
      });
    }
  }

  function handleSaveDraft() {
    if (isSent || localStatus === "copied") return;
    setFeedback(null);
    startTransition(async () => {
      ensureOriginalCaptured();
      const res = await saveDraftEditsAction({
        businessId: draft.businessId,
        campaignId: draft.campaignId,
        prospectId: draft.prospectId,
        draftId: draft.id,
        subject,
        body,
        bodyHtml: isEmail ? bodyHtml : null,
        recipientEmail: to.trim() || null,
        cc: cc.trim() || null,
        bcc: bcc.trim() || null,
      });
      if (res.ok) {
        setSavedSnapshot({ to, cc, bcc, subject, body, bodyHtml });
        if (res.status) setLocalStatus(res.status);
        setFeedback({ type: "ok", text: "Draft saved." });
        router.refresh();
      } else {
        setFeedback({ type: "error", text: res.message });
      }
    });
  }

  function handleSend(mode: "send_email" | "confirm_manual_sent") {
    setFeedback(null);
    setSentResultMessage(null);
    if (mode === "send_email" && !to.trim()) {
      setFeedback({ type: "error", text: "Enter a recipient email address before sending." });
      return;
    }
    if (mode === "send_email" && !selectedProviderReady) {
      setFeedback({
        type: "error",
        text:
          emailProvider === "gmail"
            ? "Connect Gmail in Settings before sending."
            : "Configure Resend in Settings before sending.",
      });
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch("/api/outreach/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            businessId: draft.businessId,
            campaignId: draft.campaignId,
            prospectId: draft.prospectId,
            draftId: draft.id,
            mode,
            approveAndSend: true,
            emailProvider,
            recipientEmail: to.trim() || null,
            cc: cc.trim() || null,
            bcc: bcc.trim() || null,
            subject: isEmail ? subject : undefined,
            body,
            htmlBody: isEmail ? bodyHtml : null,
          }),
        });
        const json = (await res.json()) as {
          ok: boolean;
          message?: string;
          error?: string;
          gmailThreadId?: string | null;
        };
        if (json.ok) {
          setSavedSnapshot({ to, cc, bcc, subject, body, bodyHtml });
          setLocalStatus("copied");
          const msg = json.message ?? "Email sent.";
          setSentResultMessage(msg);
          setFeedback({ type: "ok", text: msg });
          onSentSuccess?.({ message: msg, gmailThreadId: json.gmailThreadId });
          router.refresh();
        } else {
          setFeedback({
            type: "error",
            text: json.message ?? json.error ?? "Unable to send email.",
          });
        }
      } catch {
        setFeedback({ type: "error", text: "Network error while sending email." });
      }
    });
  }

  function handleRegenerate() {
    if (isDirty && !window.confirm("Discard unsaved edits and regenerate a fresh AI draft?")) {
      return;
    }
    setFeedback(null);
    startTransition(async () => {
      const res = await prepareDraftsAction({
        businessId: draft.businessId,
        campaignId: draft.campaignId,
        prospectId: draft.prospectId,
        rewriteInstruction: regenInstruction.trim() || null,
        replaceUnapproved: true,
      });
      if (res.ok) {
        setShowRegen(false);
        setRegenInstruction("");
        setFeedback({ type: "ok", text: res.message });
        router.refresh();
      } else {
        setFeedback({ type: "error", text: res.message });
      }
    });
  }

  async function handleCopy() {
    const plainContent = isEmail && subject.trim() ? `${subject}\n\n${body}` : body;
    try {
      if (
        isEmail &&
        bodyHtml.trim() &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard?.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([sanitizeEmailHtml(bodyHtml)], { type: "text/html" }),
            "text/plain": new Blob([plainContent], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plainContent);
      }
      setFeedback({ type: "ok", text: "Copied to clipboard." });
    } catch {
      try {
        await navigator.clipboard.writeText(plainContent);
        setFeedback({ type: "ok", text: "Copied to clipboard." });
      } catch {
        setFeedback({ type: "error", text: "Clipboard unavailable in this browser." });
      }
    }
  }

  const displayedSubject = viewMode === "original" && originalSnapshot ? originalSnapshot.subject : subject;
  const displayedBody = viewMode === "original" && originalSnapshot ? originalSnapshot.body : body;
  const displayedBodyHtml =
    viewMode === "original" && originalSnapshot ? originalSnapshot.bodyHtml : bodyHtml;
  const disabledEdit = isPending || localStatus === "copied" || viewMode === "original";

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] shadow-xs">
      {/* Top Compose Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/70 px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Mail className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <span className="font-semibold text-[var(--sa-ink)]">
            {draft.channel === "linkedin"
              ? draft.approach === "follow_up"
                ? "LinkedIn Follow-up"
                : "LinkedIn Connection Note"
              : draft.approach === "follow_up"
                ? "Follow-up Email"
                : "Email Composer"}
          </span>
          <StatusBadge
            label={
              localStatus === "copied"
                ? "Sent"
                : localStatus === "approved"
                  ? "Approved"
                  : localStatus === "edited"
                    ? "Edited"
                    : localStatus === "rejected"
                      ? "Rejected"
                      : "Draft"
            }
            tone={
              localStatus === "copied"
                ? "success"
                : localStatus === "approved"
                  ? "info"
                  : localStatus === "rejected"
                    ? "danger"
                    : "warning"
            }
          />
          {isDirty ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Unsaved changes
            </span>
          ) : null}
          {draft.suppressed ? <StatusBadge label="Suppressed" tone="danger" /> : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {originalSnapshot ? (
            <div className="inline-flex rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("edited")}
                className={`rounded-md px-2 py-0.5 font-medium ${
                  viewMode === "edited"
                    ? "bg-indigo-600 text-white"
                    : "text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
                }`}
              >
                Edited
              </button>
              <button
                type="button"
                onClick={() => setViewMode("original")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                  viewMode === "original"
                    ? "bg-slate-700 text-white"
                    : "text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
                }`}
              >
                <History className="h-3 w-3" aria-hidden="true" />
                Original AI
              </button>
            </div>
          ) : null}
          {isEmail && gmailConnected && resendConfigured ? (
            <select
              aria-label="Sending provider"
              value={emailProvider}
              onChange={(e) => setEmailProvider(e.target.value as "gmail" | "resend")}
              className="h-7 rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] px-2 text-[11px] text-[var(--sa-ink)]"
            >
              <option value="gmail">Gmail ({gmailAddress})</option>
              <option value="resend">Resend API</option>
            </select>
          ) : isEmail && gmailConnected ? (
            <span className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
              From: {gmailAddress}
            </span>
          ) : isEmail ? (
            <Link
              href="/settings"
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 hover:underline dark:text-amber-300"
            >
              Connect Gmail in Settings
            </Link>
          ) : null}
        </div>
      </div>

      {/* Gmail-Style Fields */}
      {isEmail ? (
        <div className="divide-y divide-[var(--sa-border)] text-xs">
          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            <label htmlFor={`to-${draft.id}`} className="w-14 shrink-0 font-medium text-[var(--sa-muted)]">
              To
            </label>
            <input
              id={`to-${draft.id}`}
              type="email"
              disabled={isPending || localStatus === "copied"}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="recipient@company.com"
              className="min-w-48 flex-1 bg-transparent py-0.5 text-xs text-[var(--sa-ink)] outline-none placeholder:text-[var(--sa-muted)] disabled:opacity-60"
            />
            {draft.recipientEmailVerified && to.trim().toLowerCase() === (draft.recipientEmail ?? "").toLowerCase() ? (
              <StatusBadge label="Verified" tone="success" />
            ) : to.trim() ? (
              <StatusBadge label="Unverified" tone="warning" />
            ) : (
              <StatusBadge label="Missing email" tone="neutral" />
            )}
            <div className="flex items-center gap-2 text-[11px] font-medium text-[var(--sa-muted)]">
              {!showCc ? (
                <button type="button" onClick={() => setShowCc(true)} className="hover:text-[var(--sa-ink)]">
                  Cc
                </button>
              ) : null}
              {!showBcc ? (
                <button type="button" onClick={() => setShowBcc(true)} className="hover:text-[var(--sa-ink)]">
                  Bcc
                </button>
              ) : null}
            </div>
          </div>

          {showCc ? (
            <div className="flex items-center gap-2 px-4 py-2">
              <label htmlFor={`cc-${draft.id}`} className="w-14 shrink-0 font-medium text-[var(--sa-muted)]">
                Cc
              </label>
              <input
                id={`cc-${draft.id}`}
                type="text"
                disabled={isPending || localStatus === "copied"}
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="colleague@company.com, second@company.com"
                className="flex-1 bg-transparent py-0.5 text-xs text-[var(--sa-ink)] outline-none placeholder:text-[var(--sa-muted)] disabled:opacity-60"
              />
            </div>
          ) : null}

          {showBcc ? (
            <div className="flex items-center gap-2 px-4 py-2">
              <label htmlFor={`bcc-${draft.id}`} className="w-14 shrink-0 font-medium text-[var(--sa-muted)]">
                Bcc
              </label>
              <input
                id={`bcc-${draft.id}`}
                type="text"
                disabled={isPending || localStatus === "copied"}
                value={bcc}
                onChange={(e) => setBcc(e.target.value)}
                placeholder="optional@yourdomain.com"
                className="flex-1 bg-transparent py-0.5 text-xs text-[var(--sa-ink)] outline-none placeholder:text-[var(--sa-muted)] disabled:opacity-60"
              />
            </div>
          ) : null}

          <div className="flex items-center gap-2 px-4 py-2">
            <label htmlFor={`subj-${draft.id}`} className="w-14 shrink-0 font-medium text-[var(--sa-muted)]">
              Subject
            </label>
            <input
              id={`subj-${draft.id}`}
              type="text"
              disabled={disabledEdit}
              maxLength={200}
              value={displayedSubject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Email subject line"
              className="flex-1 bg-transparent py-0.5 text-xs font-medium text-[var(--sa-ink)] outline-none placeholder:text-[var(--sa-muted)] disabled:opacity-60"
            />
          </div>
        </div>
      ) : null}

      {/* Sign-off detection warning for older AI drafts */}
      {hasTrailingSignOff && localStatus !== "copied" && viewMode === "edited" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-800 dark:text-amber-200">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              This draft ends with a sign-off line. Your connected Gmail signature will be appended automatically on send.
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              setBody((prev) => stripTrailingEmailSignOff(prev, senderBusinessName));
              if (isEmail) {
                setBodyHtml((prev) => stripTrailingSignOffFromHtml(prev, senderBusinessName));
                setEditorResetSeq((n) => n + 1);
              }
            }}
            className="rounded-md bg-amber-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-amber-700"
          >
            Remove sign-off
          </button>
        </div>
      ) : null}

      {/* Read-only original AI preview bar */}
      {viewMode === "original" && originalSnapshot ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sa-border)] bg-slate-500/10 px-4 py-1.5 text-[11px] text-[var(--sa-ink-secondary)]">
          <span>Viewing preserved original AI draft (read-only).</span>
          <button
            type="button"
            disabled={localStatus === "copied"}
            onClick={() => {
              setSubject(originalSnapshot.subject);
              setBody(originalSnapshot.body);
              if (isEmail) {
                setBodyHtml(originalSnapshot.bodyHtml);
                setEditorResetSeq((n) => n + 1);
              }
              setViewMode("edited");
            }}
            className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline disabled:opacity-50 dark:text-indigo-400"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Restore into editor
          </button>
        </div>
      ) : null}

      {/* Spacious Email Body Editor (Rich Text for Email, Plain Textarea for LinkedIn/WhatsApp) */}
      <div className="px-4 py-3">
        {isEmail ? (
          <RichTextEmailEditor
            key={`${draft.id}-${viewMode}-${editorResetSeq}`}
            initialHtml={displayedBodyHtml}
            readOnly={disabledEdit}
            ariaLabel="Email body"
            placeholder="Write or refine your message…"
            onChange={({ html, text }) => {
              setBodyHtml(html);
              setBody(text);
            }}
          />
        ) : (
          <textarea
            aria-label="Message body"
            rows={5}
            maxLength={6000}
            disabled={disabledEdit}
            value={displayedBody}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write or refine your message…"
            className="min-h-44 w-full resize-y bg-transparent font-sans text-sm leading-relaxed text-[var(--sa-ink)] outline-none placeholder:text-[var(--sa-muted)] disabled:opacity-75"
          />
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[var(--sa-border)] pt-2 text-[11px] text-[var(--sa-muted)]">
          <span>
            {isEmail
              ? "Your Gmail signature is appended automatically once when sent — end naturally after your last sentence."
              : `${body.length}/300 chars (LinkedIn note limit)`}
          </span>
          <span className="font-mono text-[10px]">
            {wordCount} words{draft.verifiedDetailReferenced ? " · grounded in verified research" : ""}
          </span>
        </div>
      </div>

      {/* Inline Regenerate Drawer */}
      {showRegen && localStatus !== "copied" ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/50 px-4 py-2.5 text-xs">
          <input
            type="text"
            value={regenInstruction}
            onChange={(e) => setRegenInstruction(e.target.value)}
            placeholder='Optional rewrite guidance (e.g. "shorter", "more direct", "international tone")'
            className="min-w-56 flex-1 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2.5 py-1.5 text-xs text-[var(--sa-ink)]"
          />
          <button
            type="button"
            disabled={isPending}
            onClick={handleRegenerate}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            {isPending ? "Regenerating…" : "Generate New Draft"}
          </button>
          <button
            type="button"
            onClick={() => setShowRegen(false)}
            className="px-2 py-1 text-xs text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
          >
            Cancel
          </button>
        </div>
      ) : null}

      {/* Feedback Banner */}
      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs ${
            feedback.type === "error"
              ? "border-rose-500/20 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              : "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {feedback.type === "error" ? (
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{feedback.text}</span>
          </span>
          {sentResultMessage && onGoNextProspect ? (
            <button
              type="button"
              onClick={onGoNextProspect}
              className="rounded-lg bg-emerald-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
            >
              Next: {nextProspectLabel || "Prospect"} →
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Primary Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/60 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {isEmail && localStatus !== "copied" && !draft.suppressed ? (
            <button
              type="button"
              disabled={isPending || !to.trim() || !selectedProviderReady}
              onClick={() => handleSend("send_email")}
              className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {selectedProviderReady
                  ? `Send via ${emailProvider === "gmail" ? "Gmail" : "Resend"}`
                  : emailProvider === "gmail"
                    ? "Connect Gmail First"
                    : "Configure Resend First"}
              </span>
            </button>
          ) : null}

          {localStatus !== "copied" ? (
            <button
              type="button"
              disabled={isPending || !body.trim()}
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3.5 py-2 text-xs font-medium text-[var(--sa-ink)] hover:bg-[var(--sa-surface-subtle)] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save Draft</span>
            </button>
          ) : null}

          {localStatus !== "copied" ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowRegen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:text-[var(--sa-ink)]"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Regenerate</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-xs font-medium text-[var(--sa-ink-secondary)] hover:text-[var(--sa-ink)]"
          >
            <ClipboardCopy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Copy</span>
          </button>

          {draft.profileUrl && !isEmail ? (
            <a
              href={draft.profileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--sa-border)] bg-[var(--sa-surface)] px-3 py-2 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              <span>Open Profile</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {localStatus !== "copied" && !draft.suppressed ? (
            <button
              type="button"
              disabled={isPending}
              onClick={() => handleSend("confirm_manual_sent")}
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-[var(--sa-muted)] hover:text-emerald-700 dark:hover:text-emerald-400"
            >
              <span>Mark Sent Manually</span>
            </button>
          ) : null}
          {draft.tracking && draft.tracking.deliveryState !== "not_sent" ? (
            <StatusBadge
              label={draft.tracking.deliveryLabel}
              tone={
                draft.tracking.deliveryState === "bounced"
                  ? "danger"
                  : draft.tracking.deliveryState === "delivered_verified"
                    ? "success"
                    : "info"
              }
            />
          ) : null}
        </div>
      </div>

      {/* Compact Tracking Timeline for Sent Drafts */}
      {draft.tracking && draft.tracking.deliveryState !== "not_sent" ? (
        <div className="border-t border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/35 px-4 py-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[var(--sa-muted)]">
            <span>{draft.tracking.deliveryNote}</span>
            {draft.tracking.humanOpenCount > 0 ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                {draft.tracking.humanOpenCount} likely-human open(s)
              </span>
            ) : null}
            {draft.tracking.proxyOpenCount > 0 ? (
              <span>{draft.tracking.proxyOpenCount} image proxy</span>
            ) : null}
            {draft.tracking.automatedOpenCount > 0 ? (
              <span>{draft.tracking.automatedOpenCount} automated/MPP</span>
            ) : null}
            {draft.tracking.clickCount > 0 ? (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                {draft.tracking.clickCount} click(s)
              </span>
            ) : null}
            {draft.tracking.gmailThreadId ? (
              <span className="font-mono text-[10px]">thread: {draft.tracking.gmailThreadId}</span>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
