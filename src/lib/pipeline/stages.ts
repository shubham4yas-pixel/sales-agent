import type { JsonValue, SalesPipelineStage } from "@/types/database";

export type PipelineStage13Key =
  | "new_prospect"
  | "researched"
  | "qualified"
  | "ready_to_contact"
  | "contacted"
  | "replied"
  | "meeting_scheduled"
  | "demo_completed"
  | "proposal_sent"
  | "negotiation"
  | "won"
  | "lost"
  | "not_interested";

export interface PipelineStageDefinition {
  key: PipelineStage13Key;
  label: string;
  shortLabel: string;
  dbStage: SalesPipelineStage;
  tone: "neutral" | "info" | "warning" | "success" | "danger";
  order: number;
}

/**
 * Canonical 13-stage sales pipeline mapped cleanly onto the EXISTING
 * `sales_prospects.pipeline_stage` CHECK constraint (migration 001):
 *   - `ready_to_contact` uses `pipeline_stage='qualified'` + `discovery_metadata.workflow_stage='ready_to_contact'`
 *   - `not_interested` uses `pipeline_stage='lost'` + `lost_reason='not_interested'`
 * Zero database migrations required; zero risk to existing records.
 */
export const PIPELINE_STAGES_13: readonly PipelineStageDefinition[] = Object.freeze([
  { key: "new_prospect", label: "New Prospect", shortLabel: "New", dbStage: "new", tone: "neutral", order: 1 },
  { key: "researched", label: "Researched", shortLabel: "Researched", dbStage: "researched", tone: "info", order: 2 },
  { key: "qualified", label: "Qualified", shortLabel: "Qualified", dbStage: "qualified", tone: "info", order: 3 },
  { key: "ready_to_contact", label: "Ready to Contact", shortLabel: "Ready", dbStage: "qualified", tone: "warning", order: 4 },
  { key: "contacted", label: "Contacted", shortLabel: "Contacted", dbStage: "contacted", tone: "info", order: 5 },
  { key: "replied", label: "Replied", shortLabel: "Replied", dbStage: "responded", tone: "success", order: 6 },
  { key: "meeting_scheduled", label: "Meeting Scheduled", shortLabel: "Meeting", dbStage: "demo_scheduled", tone: "success", order: 7 },
  { key: "demo_completed", label: "Demo Completed", shortLabel: "Demo Done", dbStage: "demo_completed", tone: "success", order: 8 },
  { key: "proposal_sent", label: "Proposal Sent", shortLabel: "Proposal", dbStage: "proposal_sent", tone: "warning", order: 9 },
  { key: "negotiation", label: "Negotiation", shortLabel: "Negotiating", dbStage: "negotiation", tone: "warning", order: 10 },
  { key: "won", label: "Won", shortLabel: "Won", dbStage: "won", tone: "success", order: 11 },
  { key: "lost", label: "Lost", shortLabel: "Lost", dbStage: "lost", tone: "danger", order: 12 },
  { key: "not_interested", label: "Not Interested", shortLabel: "Not Int.", dbStage: "lost", tone: "danger", order: 13 },
]);

const STAGE_MAP = new Map<PipelineStage13Key, PipelineStageDefinition>(
  PIPELINE_STAGES_13.map((s) => [s.key, s]),
);

export function getPipelineStageDefinition(key: PipelineStage13Key): PipelineStageDefinition {
  return STAGE_MAP.get(key) ?? PIPELINE_STAGES_13[0];
}

export function isPipelineStage13Key(value: string): value is PipelineStage13Key {
  return STAGE_MAP.has(value as PipelineStage13Key);
}

/**
 * Resolves the canonical 13-stage UI key from existing DB columns without altering schema.
 */
export function resolvePipelineStage13(input: {
  pipeline_stage: SalesPipelineStage;
  lost_reason?: string | null;
  discovery_metadata?: JsonValue;
}): PipelineStage13Key {
  const meta =
    input.discovery_metadata &&
    typeof input.discovery_metadata === "object" &&
    !Array.isArray(input.discovery_metadata)
      ? (input.discovery_metadata as Record<string, unknown>)
      : null;

  if (input.pipeline_stage === "lost") {
    if (input.lost_reason && /not[_\s-]?interested|unsubscrib|opt[_\s-]?out/i.test(input.lost_reason)) {
      return "not_interested";
    }
    return "lost";
  }

  if (input.pipeline_stage === "qualified" && meta?.workflow_stage === "ready_to_contact") {
    return "ready_to_contact";
  }

  switch (input.pipeline_stage) {
    case "new":
      return "new_prospect";
    case "researched":
      return "researched";
    case "qualified":
    case "follow_up_required":
      return "qualified";
    case "contacted":
      return "contacted";
    case "responded":
      return "replied";
    case "demo_scheduled":
      return "meeting_scheduled";
    case "demo_completed":
      return "demo_completed";
    case "proposal_sent":
      return "proposal_sent";
    case "negotiation":
      return "negotiation";
    case "won":
      return "won";
    default:
      return "new_prospect";
  }
}

/**
 * Converts a 13-stage UI key into safe existing DB columns for `sales_prospects`.
 */
export function mapPipelineStage13ToDbUpdate(
  stageKey: PipelineStage13Key,
  existingMetadata?: JsonValue,
): {
  pipeline_stage: SalesPipelineStage;
  lost_reason?: string | null;
  discovery_metadata: JsonValue;
} {
  const baseMeta =
    existingMetadata && typeof existingMetadata === "object" && !Array.isArray(existingMetadata)
      ? { ...(existingMetadata as Record<string, JsonValue | undefined>) }
      : {};

  if (stageKey === "ready_to_contact") {
    baseMeta.workflow_stage = "ready_to_contact";
    return {
      pipeline_stage: "qualified",
      lost_reason: null,
      discovery_metadata: baseMeta,
    };
  }

  // Clear ready_to_contact sub-state when moving to any other stage
  if (baseMeta.workflow_stage === "ready_to_contact") {
    delete baseMeta.workflow_stage;
  }

  if (stageKey === "not_interested") {
    return {
      pipeline_stage: "lost",
      lost_reason: "not_interested",
      discovery_metadata: baseMeta,
    };
  }

  if (stageKey === "lost") {
    return {
      pipeline_stage: "lost",
      lost_reason: "lost",
      discovery_metadata: baseMeta,
    };
  }

  const def = getPipelineStageDefinition(stageKey);
  return {
    pipeline_stage: def.dbStage,
    lost_reason: null,
    discovery_metadata: baseMeta,
  };
}
