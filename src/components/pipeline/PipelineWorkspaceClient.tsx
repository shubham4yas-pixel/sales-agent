"use client";

import { Fragment, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Filter,
  Info,
  Mail,
  MessageSquare,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import {
  addProspectNoteAction,
  updateProspectFollowupDateAction,
  updateProspectPipelineStageAction,
} from "@/app/actions/pipeline";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  CampaignPipelineWorkspaceData,
  PipelineProspectItem,
} from "@/lib/data/pipeline";
import {
  getPipelineStageDefinition,
  PIPELINE_STAGES_13,
  type PipelineStage13Key,
} from "@/lib/pipeline/stages";

type ScoreFilter = "all" | "70_plus" | "55_plus" | "40_54" | "below_40" | "unscored";
type ContactFilter =
  | "all"
  | "verified_email"
  | "any_email"
  | "named_dm"
  | "has_phone"
  | "whatsapp"
  | "missing_email";
type SortOption = "score_desc" | "score_asc" | "name_asc" | "last_interaction" | "followup_due";

function formatShortDate(value: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function ProspectDetailPanel({
  prospect,
  businessId,
  campaignId,
  onFeedback,
}: {
  prospect: PipelineProspectItem;
  businessId: string;
  campaignId: string;
  onFeedback: (type: "ok" | "error", text: string) => void;
}) {
  const router = useRouter();
  const [noteText, setNoteText] = useState("");
  const [dueDate, setDueDate] = useState(
    prospect.followup_due_at ? prospect.followup_due_at.slice(0, 10) : "",
  );
  const [pending, startTransition] = useTransition();

  return (
    <div className="grid gap-4 border-t border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/35 p-4 text-xs lg:grid-cols-3">
      {/* Column 1: Research, Evidence & Decision-Makers */}
      <div className="space-y-3">
        <div>
          <h4 className="font-semibold text-[var(--sa-ink)]">Research &amp; Opportunity</h4>
          <p className="mt-1 text-[var(--sa-ink-secondary)]">
            {prospect.research_summary ?? prospect.description ?? "No research summary recorded."}
          </p>
          {prospect.business_opportunity ? (
            <p className="mt-1.5 rounded-lg border border-indigo-500/20 bg-indigo-500/5 p-2 text-[11px] text-[var(--sa-ink-secondary)]">
              <strong className="text-[var(--sa-ink)]">Opportunity:</strong> {prospect.business_opportunity}
            </p>
          ) : null}
          {prospect.qualification_reasoning ? (
            <p className="mt-1.5 text-[11px] text-[var(--sa-muted)]">
              <strong className="text-[var(--sa-ink-secondary)]">Qualification basis:</strong>{" "}
              {prospect.qualification_reasoning}
            </p>
          ) : null}
        </div>

        <div>
          <h4 className="font-semibold text-[var(--sa-ink)]">
            Verified Evidence ({prospect.evidence_count})
          </h4>
          {prospect.verified_facts.length > 0 ? (
            <ul className="mt-1.5 space-y-1.5">
              {prospect.verified_facts.slice(0, 4).map((f, i) => (
                <li key={i} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-2 text-[11px]">
                  <span className="font-medium capitalize text-[var(--sa-ink)]">
                    {f.topic.replace(/_/g, " ")}
                  </span>
                  <p className="mt-0.5 text-[var(--sa-ink-secondary)]">“{f.quote || f.claim}”</p>
                  {f.url ? (
                    <a
                      href={f.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 block truncate text-[10px] text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      {f.url}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[var(--sa-muted)]">No evidence items stored.</p>
          )}
        </div>

        <div>
          <h4 className="font-semibold text-[var(--sa-ink)]">
            Decision-Makers &amp; Contacts ({prospect.decision_makers.length})
          </h4>
          {prospect.decision_makers.length > 0 ? (
            <ul className="mt-1.5 space-y-1.5">
              {prospect.decision_makers.map((dm) => (
                <li key={dm.id} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--sa-ink)]">
                      {dm.full_name || "Role contact route"} · {dm.designation}
                    </span>
                    <StatusBadge
                      label={dm.verification_status}
                      tone={dm.verification_status === "verified" ? "success" : "warning"}
                    />
                  </div>
                  {dm.public_business_email ? (
                    <p className="mt-0.5 font-mono text-[10px] text-[var(--sa-ink-secondary)]">
                      {dm.public_business_email}
                    </p>
                  ) : null}
                  {dm.public_business_phone ? (
                    <p className="font-mono text-[10px] text-[var(--sa-muted)]">
                      {dm.public_business_phone}
                    </p>
                  ) : null}
                  {dm.source_url ? (
                    <a
                      href={dm.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block truncate text-[10px] text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Source: {dm.source_url}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[var(--sa-muted)]">No decision-maker records found.</p>
          )}
        </div>
      </div>

      {/* Column 2: Personalised Outreach Drafts & Email Tracking */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-semibold text-[var(--sa-ink)]">
            Outreach Drafts ({prospect.drafts.length})
          </h4>
          <Link
            href="/outreach"
            className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
          >
            Approve / Send in Outreach →
          </Link>
        </div>

        {prospect.drafts.length > 0 ? (
          <ul className="space-y-2">
            {prospect.drafts.map((d) => (
              <li key={d.id} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge label={d.channel} tone="neutral" />
                    <StatusBadge label={d.approach.replace(/_/g, " ")} tone="neutral" />
                    <StatusBadge
                      label={d.status === "copied" ? "sent / logged" : d.status}
                      tone={
                        d.status === "copied"
                          ? "success"
                          : d.status === "approved"
                            ? "info"
                            : d.status === "rejected"
                              ? "danger"
                              : "warning"
                      }
                    />
                  </div>
                  <span className="font-mono text-[10px] text-[var(--sa-muted)]">
                    {formatShortDate(d.created_at)}
                  </span>
                </div>
                {d.subject ? (
                  <p className="mt-1.5 font-semibold text-[var(--sa-ink)]">Subject: {d.subject}</p>
                ) : null}
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[var(--sa-ink-secondary)]">
                  {d.body.slice(0, 420)}
                  {d.body.length > 420 ? "…" : ""}
                </p>
                {d.tracking && d.tracking.deliveryState !== "not_sent" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--sa-border)] pt-1.5 text-[10px]">
                    <StatusBadge
                      label={d.tracking.deliveryLabel}
                      tone={
                        d.tracking.deliveryState === "bounced"
                          ? "danger"
                          : d.tracking.deliveryState === "delivered_verified"
                            ? "success"
                            : "info"
                      }
                    />
                    {d.tracking.humanOpenCount > 0 ? (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        {d.tracking.humanOpenCount} likely-human open(s)
                      </span>
                    ) : null}
                    {d.tracking.proxyOpenCount > 0 ? (
                      <span className="text-[var(--sa-muted)]">
                        {d.tracking.proxyOpenCount} image proxy
                      </span>
                    ) : null}
                    {d.tracking.automatedOpenCount > 0 ? (
                      <span className="text-[var(--sa-muted)]">
                        {d.tracking.automatedOpenCount} automated/MPP
                      </span>
                    ) : null}
                    {d.tracking.clickCount > 0 ? (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        {d.tracking.clickCount} click(s)
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[var(--sa-muted)]">No drafts generated yet.</p>
        )}
      </div>

      {/* Column 3: Manual Notes, Follow-up Date & Activity / Reply History */}
      <div className="space-y-3">
        <div className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-3">
          <h4 className="font-semibold text-[var(--sa-ink)]">Follow-up Due Date</h4>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="h-8 flex-1 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2 text-xs text-[var(--sa-ink)]"
            />
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = await updateProspectFollowupDateAction({
                    businessId,
                    campaignId,
                    prospectId: prospect.id,
                    dueDate: dueDate || null,
                  });
                  onFeedback(res.ok ? "ok" : "error", res.message);
                  if (res.ok) router.refresh();
                })
              }
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
            >
              Save Date
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-3">
          <h4 className="font-semibold text-[var(--sa-ink)]">Add Sales Note</h4>
          <textarea
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Log a call summary, qualification observation, objection, or next step…"
            className="mt-1.5 w-full rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] p-2 text-xs text-[var(--sa-ink)]"
          />
          <button
            type="button"
            disabled={pending || !noteText.trim()}
            onClick={() =>
              startTransition(async () => {
                const res = await addProspectNoteAction({
                  businessId,
                  campaignId,
                  prospectId: prospect.id,
                  note: noteText,
                });
                onFeedback(res.ok ? "ok" : "error", res.message);
                if (res.ok) {
                  setNoteText("");
                  router.refresh();
                }
              })
            }
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
          >
            <MessageSquare className="h-3 w-3" aria-hidden="true" />
            <span>Save Note</span>
          </button>
        </div>

        {prospect.reply_history.length > 0 ? (
          <div>
            <h4 className="font-semibold text-[var(--sa-ink)]">
              Reply History ({prospect.reply_history.length})
            </h4>
            <ul className="mt-1 space-y-1.5">
              {prospect.reply_history.map((r) => (
                <li key={r.id} className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2 text-[11px]">
                  <p className="text-[var(--sa-ink-secondary)]">{r.summary}</p>
                  <p className="font-mono text-[10px] text-[var(--sa-muted)]">
                    {new Date(r.occurred_at).toLocaleString()}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div>
          <h4 className="font-semibold text-[var(--sa-ink)]">
            Activity Timeline ({prospect.recent_activities.length})
          </h4>
          {prospect.recent_activities.length > 0 ? (
            <ul className="mt-1 space-y-1.5">
              {prospect.recent_activities.map((a) => (
                <li key={a.id} className="rounded-lg border border-[var(--sa-border)] bg-[var(--sa-surface)] p-2 text-[11px]">
                  <p className="text-[var(--sa-ink-secondary)]">{a.summary}</p>
                  <p className="font-mono text-[10px] text-[var(--sa-muted)]">
                    {a.activity_type.replace(/_/g, " ")} · {new Date(a.occurred_at).toLocaleString()}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-[var(--sa-muted)]">No activities logged yet.</p>
          )}
        </div>

        <Link
          href={`/prospects/${prospect.id}`}
          className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
        >
          Open Full Prospect Dossier <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function PipelineWorkspaceClient({
  businessId,
  availableCampaigns,
  data,
}: {
  businessId: string;
  availableCampaigns: Array<{ id: string; name: string; prospects_created: number; status: string }>;
  data: CampaignPipelineWorkspaceData;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  const [search, setSearch] = useState("");
  const [industry, setIndustry] = useState("all");
  const [location, setLocation] = useState("all");
  const [scoreFilter, setScoreFilter] = useState<ScoreFilter>("all");
  const [stageFilter, setStageFilter] = useState<PipelineStage13Key | "all">("all");
  const [contactFilter, setContactFilter] = useState<ContactFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("score_desc");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = data.prospects.filter((p) => {
      if (stageFilter !== "all" && p.stage13 !== stageFilter) return false;
      if (industry !== "all" && (p.industry ?? "") !== industry) return false;
      if (
        location !== "all" &&
        (p.country ?? "") !== location &&
        (p.location ?? "") !== location
      ) {
        return false;
      }

      if (scoreFilter === "70_plus" && (p.latest_score ?? -1) < 70) return false;
      if (scoreFilter === "55_plus" && (p.latest_score ?? -1) < 55) return false;
      if (
        scoreFilter === "40_54" &&
        ((p.latest_score ?? -1) < 40 || (p.latest_score ?? 999) > 54)
      ) {
        return false;
      }
      if (scoreFilter === "below_40" && (p.latest_score === null || p.latest_score >= 40)) {
        return false;
      }
      if (scoreFilter === "unscored" && p.latest_score !== null) return false;

      if (contactFilter === "verified_email" && p.email_verification_status !== "verified") {
        return false;
      }
      if (contactFilter === "any_email" && p.email_verification_status === "missing") {
        return false;
      }
      if (contactFilter === "named_dm" && !p.has_named_decision_maker) return false;
      if (contactFilter === "has_phone" && !p.primary_contact_phone) return false;
      if (
        contactFilter === "whatsapp" &&
        p.whatsapp_status !== "detected_support" &&
        p.whatsapp_status !== "detected_mention"
      ) {
        return false;
      }
      if (contactFilter === "missing_email" && p.email_verification_status !== "missing") {
        return false;
      }

      if (q) {
        const hay = [
          p.business_name,
          p.normalized_domain ?? "",
          p.industry ?? "",
          p.location ?? "",
          p.country ?? "",
          p.primary_contact_name ?? "",
          p.primary_contact_email ?? "",
          p.business_opportunity ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "score_asc") return (a.latest_score ?? -1) - (b.latest_score ?? -1);
      if (sortBy === "name_asc") return a.business_name.localeCompare(b.business_name);
      if (sortBy === "last_interaction") {
        return Date.parse(b.last_interaction_at ?? "0") - Date.parse(a.last_interaction_at ?? "0");
      }
      if (sortBy === "followup_due") {
        const ad = a.followup_due_at ? Date.parse(a.followup_due_at) : Number.MAX_SAFE_INTEGER;
        const bd = b.followup_due_at ? Date.parse(b.followup_due_at) : Number.MAX_SAFE_INTEGER;
        return ad - bd;
      }
      return (b.latest_score ?? -1) - (a.latest_score ?? -1);
    });
    return list;
  }, [data.prospects, stageFilter, industry, location, scoreFilter, contactFilter, search, sortBy]);

  const m = data.metrics;

  function resetFilters() {
    setSearch("");
    setIndustry("all");
    setLocation("all");
    setScoreFilter("all");
    setStageFilter("all");
    setContactFilter("all");
    setSortBy("score_desc");
  }

  function handleStageChange(prospect: PipelineProspectItem, nextStage: PipelineStage13Key) {
    setFeedback(null);
    startTransition(async () => {
      const res = await updateProspectPipelineStageAction({
        businessId,
        campaignId: data.campaign.id,
        prospectId: prospect.id,
        stage: nextStage,
      });
      setFeedback({ type: res.ok ? "ok" : "error", text: res.message });
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales Pipeline & Outreach Tracker"
        description={`${data.campaign.name} · Centralized research, decision-makers, drafts, follow-ups, and 13-stage pipeline management.`}
        badge={
          <StatusBadge
            label={`${m.totalProspects} prospects · ${m.totalDrafts} drafts`}
            tone="info"
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Switch campaign"
              value={data.campaign.id}
              onChange={(e) => router.push(`/pipeline?campaign=${encodeURIComponent(e.target.value)}`)}
              className="h-9 max-w-72 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-surface)] px-3 text-xs font-medium text-[var(--sa-ink)]"
            >
              {availableCampaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.prospects_created})
                </option>
              ))}
            </select>
            <Link
              href="/outreach"
              className="sa-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Outreach Console ({m.draftsAwaitingApproval})</span>
            </Link>
          </div>
        }
      />

      {/* Campaign Dashboard KPI Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-3.5">
          <p className="text-[11px] font-medium text-[var(--sa-muted)]">Total Prospects</p>
          <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">{m.totalProspects}</p>
          <p className="text-[10px] text-[var(--sa-muted)]">
            {m.withVerifiedEmail} verified email · {m.withNamedDecisionMaker} named DM
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] font-medium text-[var(--sa-muted)]">Qualified / Ready</p>
          <p className="mt-1 text-2xl font-semibold text-indigo-600 dark:text-indigo-400">
            {m.qualifiedProspects}
            <span className="ml-1.5 text-sm font-normal text-[var(--sa-muted)]">
              ({m.readyToContact} ready)
            </span>
          </p>
          <p className="text-[10px] text-[var(--sa-muted)]">
            Qualification rate: {m.qualificationRatePct}%
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] font-medium text-[var(--sa-muted)]">Contacted / Replied</p>
          <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">
            {m.contacted}
            <span className="ml-1.5 text-sm font-normal text-emerald-600 dark:text-emerald-400">
              / {m.repliesReceived} replied
            </span>
          </p>
          <p className="text-[10px] text-[var(--sa-muted)]">
            Reply rate: {m.replyRatePct}%
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] font-medium text-[var(--sa-muted)]">Meetings / Demos / Proposals</p>
          <p className="mt-1 text-2xl font-semibold text-[var(--sa-ink)]">
            {m.meetingsBooked} / {m.demosCompleted} / {m.proposalsSent}
          </p>
          <p className="text-[10px] text-[var(--sa-muted)]">
            Meeting rate: {m.meetingRatePct}%
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] font-medium text-[var(--sa-muted)]">Won / Lost / Not Interested</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-700 dark:text-emerald-400">
            {m.wonDeals}
            <span className="ml-1.5 text-sm font-normal text-rose-600 dark:text-rose-400">
              / {m.lostDeals} / {m.notInterested}
            </span>
          </p>
          <p className="text-[10px] text-[var(--sa-muted)]">
            Win rate: {m.winRatePct}% · {m.totalDrafts} drafts ({m.draftsAwaitingApproval} pending)
          </p>
        </Card>
      </div>

      {/* Honest Delivery & Approval Notice */}
      <Card className="flex items-start gap-2.5 border-indigo-500/20 bg-indigo-500/5 p-3 text-xs text-[var(--sa-ink-secondary)]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
        <p className="leading-relaxed">
          All outreach requires explicit human approval in the{" "}
          <Link href="/outreach" className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
            Outreach Console
          </Link>
          . Email API acceptance (Gmail API) confirms <strong>submission only</strong>, never SMTP delivery;
          open pixels and image-proxy loads are separated from likely-human reads and are never treated as proof that a human read the email.
        </p>
      </Card>

      {/* Interactive 13-Stage Pipeline Bar */}
      <Card className="p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sa-muted)]">
            13-Stage Pipeline (click to filter)
          </span>
          {stageFilter !== "all" ? (
            <button
              type="button"
              onClick={() => setStageFilter("all")}
              className="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
            >
              Show all stages
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PIPELINE_STAGES_13.map((stage) => {
            const count = m.stageCounts[stage.key] ?? 0;
            const active = stageFilter === stage.key;
            return (
              <button
                key={stage.key}
                type="button"
                onClick={() => setStageFilter(active ? "all" : stage.key)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-indigo-500 bg-indigo-600 text-white"
                    : "border-[var(--sa-border)] bg-[var(--sa-surface)] text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                }`}
              >
                <span>{stage.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    active ? "bg-white/20 text-white" : "bg-[var(--sa-surface-subtle)] text-[var(--sa-muted)]"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      {/* Multi-Dimensional Filter Bar */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--sa-ink)]">
            <Filter className="h-3.5 w-3.5 text-indigo-500" aria-hidden="true" />
            <span>Filters &amp; Search ({filtered.length} of {data.prospects.length} shown)</span>
          </span>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--sa-muted)] hover:text-[var(--sa-ink)]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Reset filters</span>
          </button>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[var(--sa-muted)]" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, domain, email, contact, opportunity…"
              className="h-9 w-full rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] pr-3 pl-8 text-xs text-[var(--sa-ink)]"
            />
          </div>
          <select
            aria-label="Filter by industry"
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            className="h-9 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2.5 text-xs text-[var(--sa-ink)]"
          >
            <option value="all">All Industries</option>
            {data.industries.map((ind) => (
              <option key={ind} value={ind}>{ind}</option>
            ))}
          </select>
          <select
            aria-label="Filter by location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="h-9 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2.5 text-xs text-[var(--sa-ink)]"
          >
            <option value="all">All Locations</option>
            {data.locations.map((loc) => (
              <option key={loc} value={loc}>{loc}</option>
            ))}
          </select>
          <select
            aria-label="Filter by qualification score"
            value={scoreFilter}
            onChange={(e) => setScoreFilter(e.target.value as ScoreFilter)}
            className="h-9 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2.5 text-xs text-[var(--sa-ink)]"
          >
            <option value="all">All Scores</option>
            <option value="70_plus">70+ (High Priority)</option>
            <option value="55_plus">55+ (Qualified)</option>
            <option value="40_54">40–54 (Review)</option>
            <option value="below_40">&lt; 40 (Low Fit)</option>
            <option value="unscored">Unscored</option>
          </select>
          <select
            aria-label="Filter by contact availability"
            value={contactFilter}
            onChange={(e) => setContactFilter(e.target.value as ContactFilter)}
            className="h-9 rounded-xl border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2.5 text-xs text-[var(--sa-ink)]"
          >
            <option value="all">All Contact Types</option>
            <option value="verified_email">Verified email</option>
            <option value="any_email">Has any public email</option>
            <option value="named_dm">Named decision-maker</option>
            <option value="has_phone">Has phone number</option>
            <option value="whatsapp">WhatsApp signal</option>
            <option value="missing_email">Missing email</option>
          </select>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[var(--sa-muted)]">
              Stage:
              <select
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value as PipelineStage13Key | "all")}
                className="ml-1.5 h-8 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2 text-xs text-[var(--sa-ink)]"
              >
                <option value="all">All 13 stages</option>
                {PIPELINE_STAGES_13.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label} ({m.stageCounts[s.key] ?? 0})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="text-[var(--sa-muted)]">
            Sort:
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="ml-1.5 h-8 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2 text-xs text-[var(--sa-ink)]"
            >
              <option value="score_desc">Score (High → Low)</option>
              <option value="score_asc">Score (Low → High)</option>
              <option value="name_asc">Company (A → Z)</option>
              <option value="last_interaction">Last Interaction</option>
              <option value="followup_due">Follow-up Due</option>
            </select>
          </label>
        </div>
      </Card>

      {feedback ? (
        <p
          role={feedback.type === "error" ? "alert" : "status"}
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.type === "error"
              ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          }`}
        >
          {feedback.type === "error" ? (
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </p>
      ) : null}

      {/* Central Prospect & Outreach Tracking Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
            <thead className="border-b border-[var(--sa-border)] bg-[var(--sa-surface-subtle)]/65 text-[11px] uppercase tracking-wider text-[var(--sa-muted)]">
              <tr>
                <th className="px-3 py-3">Company / Industry</th>
                <th className="px-3 py-3">Score</th>
                <th className="px-3 py-3">Contact &amp; Email Status</th>
                <th className="px-3 py-3">Drafts &amp; Sending</th>
                <th className="px-3 py-3">Pipeline Stage</th>
                <th className="px-3 py-3">Tracking &amp; Follow-up</th>
                <th className="px-3 py-3 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sa-border)]">
              {filtered.map((p) => {
                const isExpanded = expandedId === p.id;
                const stageDef = getPipelineStageDefinition(p.stage13);
                return (
                  <Fragment key={p.id}>
                    <tr className="align-top hover:bg-[var(--sa-surface-subtle)]/35">
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/prospects/${p.id}`}
                            className="font-semibold text-[var(--sa-ink)] hover:text-indigo-600 dark:hover:text-indigo-400"
                          >
                            {p.business_name}
                          </Link>
                          {p.suppressed ? <StatusBadge label="Suppressed" tone="danger" /> : null}
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--sa-muted)]">
                          {p.industry ?? "Unspecified"}
                          {p.country || p.location
                            ? ` · ${[p.location, p.country].filter(Boolean).join(", ")}`
                            : ""}
                        </p>
                        {p.website_url ? (
                          <a
                            href={p.website_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-indigo-600 hover:underline dark:text-indigo-400"
                          >
                            {p.normalized_domain ?? p.website_url}
                            <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                          </a>
                        ) : null}
                      </td>

                      <td className="px-3 py-3">
                        {p.latest_score !== null ? (
                          <div className="space-y-1">
                            <span className="font-mono text-sm font-semibold text-[var(--sa-ink)]">
                              {p.latest_score}/100
                            </span>
                            <StatusBadge
                              label={p.priority}
                              tone={
                                p.priority === "high"
                                  ? "success"
                                  : p.priority === "medium"
                                    ? "info"
                                    : "neutral"
                              }
                            />
                            <p className="text-[10px] text-[var(--sa-muted)]">
                              {p.evidence_count} facts
                            </p>
                          </div>
                        ) : (
                          <StatusBadge label="Unscored" tone="neutral" />
                        )}
                      </td>

                      <td className="px-3 py-3">
                        <div className="space-y-1">
                          {p.primary_contact_name ? (
                            <p className="flex items-center gap-1 font-medium text-[var(--sa-ink)]">
                              <UserCheck className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                              <span>{p.primary_contact_name}</span>
                            </p>
                          ) : (
                            <p className="text-[11px] text-[var(--sa-muted)]">
                              {p.primary_contact_role ?? "No named DM"}
                            </p>
                          )}
                          {p.primary_contact_email ? (
                            <div className="flex flex-wrap items-center gap-1">
                              <Mail className="h-3 w-3 shrink-0 text-[var(--sa-muted)]" aria-hidden="true" />
                              <span className="break-all font-mono text-[10px] text-[var(--sa-ink-secondary)]">
                                {p.primary_contact_email}
                              </span>
                              <StatusBadge
                                label={p.email_verification_status}
                                tone={
                                  p.email_verification_status === "verified" ? "success" : "warning"
                                }
                              />
                            </div>
                          ) : (
                            <StatusBadge label="No email" tone="neutral" />
                          )}
                          {p.whatsapp_status === "detected_support" ? (
                            <span className="inline-block text-[10px] text-emerald-700 dark:text-emerald-400">
                              WhatsApp channel detected
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <div className="space-y-1">
                          <p className="text-[11px] text-[var(--sa-ink-secondary)]">
                            {p.draft_count} draft{p.draft_count === 1 ? "" : "s"}
                            {p.primary_channel ? ` (${p.primary_channel})` : ""}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            {p.draft_count - p.approved_draft_count - p.sent_draft_count > 0 ? (
                              <StatusBadge
                                label={`${p.draft_count - p.approved_draft_count - p.sent_draft_count} pending`}
                                tone="warning"
                              />
                            ) : null}
                            {p.approved_draft_count > 0 ? (
                              <StatusBadge label={`${p.approved_draft_count} approved`} tone="info" />
                            ) : null}
                            {p.sent_draft_count > 0 ? (
                              <StatusBadge label={`${p.sent_draft_count} sent`} tone="success" />
                            ) : null}
                          </div>
                          <p className="text-[10px] text-[var(--sa-muted)]">
                            {p.email_delivery_label}
                            {p.email_delivery_state === "submitted_gmail_api"
                              ? " (unconfirmed)"
                              : ""}
                          </p>
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <select
                          aria-label={`Pipeline stage for ${p.business_name}`}
                          disabled={isPending}
                          value={p.stage13}
                          onChange={(e) =>
                            handleStageChange(p, e.target.value as PipelineStage13Key)
                          }
                          className="h-8 rounded-lg border border-[var(--sa-border-strong)] bg-[var(--sa-canvas)] px-2 text-[11px] font-medium text-[var(--sa-ink)] disabled:opacity-50"
                        >
                          {PIPELINE_STAGES_13.map((s) => (
                            <option key={s.key} value={s.key}>
                              {s.label}
                            </option>
                          ))}
                        </select>
                        <div className="mt-1">
                          <StatusBadge label={stageDef.shortLabel} tone={stageDef.tone} />
                        </div>
                      </td>

                      <td className="px-3 py-3 text-[10px] text-[var(--sa-muted)]">
                        <p>Contacted: {formatShortDate(p.date_contacted)}</p>
                        <p>Reply: {p.reply_status === "replied" ? "Replied" : "None"}</p>
                        <p>Follow-up: {formatShortDate(p.followup_due_at)}</p>
                        <p>Last act: {formatShortDate(p.last_interaction_at)}</p>
                        {p.tracking_rollup.humanOpens > 0 ||
                        p.tracking_rollup.proxyOpens > 0 ||
                        p.tracking_rollup.clicks > 0 ? (
                          <p className="mt-0.5 text-[var(--sa-ink-secondary)]">
                            {p.tracking_rollup.humanOpens} open · {p.tracking_rollup.proxyOpens} proxy ·{" "}
                            {p.tracking_rollup.clicks} click
                          </p>
                        ) : null}
                        <p className="mt-0.5 max-w-44 truncate text-[var(--sa-ink-secondary)]" title={p.next_action ?? ""}>
                          Next: {p.next_action ?? "—"}
                        </p>
                      </td>

                      <td className="px-3 py-3 text-right">
                        <div className="flex flex-col items-end gap-1.5">
                          <Link
                            href={`/outreach?campaign=${encodeURIComponent(data.campaign.id)}&prospect=${encodeURIComponent(p.id)}`}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700"
                          >
                            <Send className="h-3 w-3" aria-hidden="true" />
                            <span>Edit &amp; Send</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--sa-border)] px-2.5 py-1 text-[11px] font-medium text-[var(--sa-ink-secondary)] hover:bg-[var(--sa-surface-subtle)]"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>{isExpanded ? "Hide" : "Inspect"}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isExpanded ? (
                      <tr>
                        <td colSpan={7} className="p-0">
                          <ProspectDetailPanel
                            prospect={p}
                            businessId={businessId}
                            campaignId={data.campaign.id}
                            onFeedback={(type, text) => setFeedback({ type, text })}
                          />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}

              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-10 text-center text-sm text-[var(--sa-muted)]">
                    No prospects match the active filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
