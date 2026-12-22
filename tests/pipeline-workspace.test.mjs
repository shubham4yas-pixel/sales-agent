import test from "node:test";
import assert from "node:assert/strict";

const {
  PIPELINE_STAGES_13,
  isPipelineStage13Key,
  mapPipelineStage13ToDbUpdate,
  resolvePipelineStage13,
} = await import("../src/lib/pipeline/stages.ts");
const { isPublicPath } = await import("../src/lib/supabase/proxy.ts");

test("PIPELINE_STAGES_13 defines all 13 ordered stages with valid migration-001 DB mappings", () => {
  assert.equal(PIPELINE_STAGES_13.length, 13);
  const labels = PIPELINE_STAGES_13.map((s) => s.label);
  assert.deepEqual(labels, [
    "New Prospect",
    "Researched",
    "Qualified",
    "Ready to Contact",
    "Contacted",
    "Replied",
    "Meeting Scheduled",
    "Demo Completed",
    "Proposal Sent",
    "Negotiation",
    "Won",
    "Lost",
    "Not Interested",
  ]);

  const validDbStages = new Set([
    "new",
    "researched",
    "qualified",
    "contacted",
    "responded",
    "demo_scheduled",
    "demo_completed",
    "proposal_sent",
    "negotiation",
    "won",
    "lost",
    "follow_up_required",
  ]);

  for (const stage of PIPELINE_STAGES_13) {
    assert.ok(isPipelineStage13Key(stage.key));
    assert.ok(validDbStages.has(stage.dbStage), `Invalid dbStage: ${stage.dbStage}`);
  }
});

test("13-stage round-trip preserves metadata and separates Ready to Contact and Not Interested cleanly", () => {
  const existingMeta = { batch: "multi_industry_dec_2026", email_status: "verified_dm" };

  // Ready to Contact sets workflow_stage inside discovery_metadata without losing existing keys
  const readyUpd = mapPipelineStage13ToDbUpdate("ready_to_contact", existingMeta);
  assert.equal(readyUpd.pipeline_stage, "qualified");
  assert.equal(readyUpd.discovery_metadata.batch, "multi_industry_dec_2026");
  assert.equal(readyUpd.discovery_metadata.workflow_stage, "ready_to_contact");
  assert.equal(
    resolvePipelineStage13({
      pipeline_stage: readyUpd.pipeline_stage,
      lost_reason: readyUpd.lost_reason,
      discovery_metadata: readyUpd.discovery_metadata,
    }),
    "ready_to_contact",
  );

  // Moving forward to Contacted clears workflow_stage cleanly
  const contactedUpd = mapPipelineStage13ToDbUpdate("contacted", readyUpd.discovery_metadata);
  assert.equal(contactedUpd.pipeline_stage, "contacted");
  assert.equal(contactedUpd.discovery_metadata.batch, "multi_industry_dec_2026");
  assert.equal("workflow_stage" in contactedUpd.discovery_metadata, false);

  // Not Interested maps to lost + lost_reason='not_interested' (automatically honored by suppression.ts!)
  const notIntUpd = mapPipelineStage13ToDbUpdate("not_interested", existingMeta);
  assert.equal(notIntUpd.pipeline_stage, "lost");
  assert.equal(notIntUpd.lost_reason, "not_interested");
  assert.equal(
    resolvePipelineStage13({
      pipeline_stage: notIntUpd.pipeline_stage,
      lost_reason: notIntUpd.lost_reason,
      discovery_metadata: notIntUpd.discovery_metadata,
    }),
    "not_interested",
  );

  // Regular Lost stays distinct from Not Interested
  const lostUpd = mapPipelineStage13ToDbUpdate("lost", existingMeta);
  assert.equal(lostUpd.pipeline_stage, "lost");
  assert.equal(lostUpd.lost_reason, "lost");
  assert.equal(
    resolvePipelineStage13({
      pipeline_stage: lostUpd.pipeline_stage,
      lost_reason: lostUpd.lost_reason,
      discovery_metadata: lostUpd.discovery_metadata,
    }),
    "lost",
  );
});

test("/pipeline route requires authentication", () => {
  assert.equal(isPublicPath("/pipeline"), false);
  assert.equal(isPublicPath("/pipeline?campaign=bef94d94-442c-4544-ad83-fa694f79234d"), false);
});
