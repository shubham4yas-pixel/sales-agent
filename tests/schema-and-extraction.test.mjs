import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");

function walkFiles(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

test("Standalone SQL migration defines multi-business schema, composite FKs, and sales_admins RLS", () => {
  const sql = fs.readFileSync(
    path.join(projectRoot, "docs/migrations/001_sales_agent_standalone.sql"),
    "utf8",
  );

  const tables = [
    "sales_admins",
    "sales_businesses",
    "sales_settings",
    "sales_campaigns",
    "sales_prospects",
    "sales_decision_makers",
    "sales_research",
    "sales_scores",
    "sales_outreach_drafts",
    "sales_activities",
    "sales_followups",
  ];

  for (const table of tables) {
    assert.ok(
      sql.includes(`CREATE TABLE IF NOT EXISTS public.${table}`),
      `Missing table ${table}`,
    );
  }

  assert.ok(sql.includes("CREATE OR REPLACE FUNCTION public.is_sales_admin()"));
  assert.ok(sql.includes("CONSTRAINT uq_sales_campaigns_id_business UNIQUE (id, business_id)"));
  assert.ok(sql.includes("FOREIGN KEY (campaign_id, business_id)"));
  assert.ok(sql.includes("FOREIGN KEY (prospect_id, business_id)"));
  assert.ok(sql.includes("USING (public.is_sales_admin())"));
  assert.ok(sql.includes("REVOKE ALL ON TABLE public.sales_admins FROM PUBLIC, anon, authenticated"));
  assert.ok(sql.includes("REVOKE ALL ON FUNCTION public.set_sales_updated_at() FROM PUBLIC, anon"));
  assert.ok(sql.includes("REFERENCES auth.users(id) ON DELETE CASCADE"));
  assert.ok(sql.includes("CONSTRAINT chk_sales_admins_email_lowercase"));
  assert.ok(sql.includes("(possible_duplicate_of IS NULL AND duplicate_business_id IS NULL) OR"));
  assert.ok(sql.includes("AND possible_duplicate_of <> id"));
});

test("Standalone SQL enforces same-business references and safe optional deletion", () => {
  const sql = fs.readFileSync(
    path.join(projectRoot, "docs/migrations/001_sales_agent_standalone.sql"),
    "utf8",
  );

  for (const relation of [
    "sales_campaigns",
    "sales_prospects",
    "sales_decision_makers",
    "sales_research",
    "sales_outreach_drafts",
  ]) {
    assert.ok(
      sql.includes(`CONSTRAINT uq_${relation}_id_business UNIQUE (id, business_id)`),
      `Missing composite referenced key for ${relation}`,
    );
  }

  for (const constraint of [
    "fk_sales_prospects_campaign_business",
    "fk_sales_prospects_duplicate_same_business",
    "fk_sales_dm_campaign_business",
    "fk_sales_dm_prospect_business",
    "fk_sales_research_campaign_business",
    "fk_sales_research_prospect_business",
    "fk_sales_scores_campaign_business",
    "fk_sales_scores_prospect_business",
    "fk_sales_scores_research_business",
    "fk_sales_drafts_campaign_business",
    "fk_sales_drafts_prospect_business",
    "fk_sales_drafts_decision_maker_business",
    "fk_sales_activities_campaign_business",
    "fk_sales_activities_prospect_business",
    "fk_sales_activities_decision_maker_business",
    "fk_sales_activities_draft_business",
    "fk_sales_followups_campaign_business",
    "fk_sales_followups_prospect_business",
    "fk_sales_followups_draft_business",
  ]) {
    assert.ok(sql.includes(`CONSTRAINT ${constraint}`), `Missing ${constraint}`);
  }

  assert.match(
    sql,
    /FOREIGN KEY \(possible_duplicate_of, duplicate_business_id\)[\s\S]*?ON DELETE SET NULL \(possible_duplicate_of, duplicate_business_id\)/,
  );
  assert.match(
    sql,
    /chk_sales_prospects_duplicate_business CHECK \([\s\S]*?possible_duplicate_of IS NULL AND duplicate_business_id IS NULL[\s\S]*?duplicate_business_id = business_id[\s\S]*?possible_duplicate_of <> id/,
  );

  for (const [column, fk, deleteAction] of [
    ["research_id", "fk_sales_scores_research_business", "research_id"],
    ["decision_maker_id", "fk_sales_drafts_decision_maker_business", "decision_maker_id"],
    ["decision_maker_id", "fk_sales_activities_decision_maker_business", "decision_maker_id"],
    ["draft_id", "fk_sales_activities_draft_business", "draft_id"],
    ["draft_id", "fk_sales_followups_draft_business", "draft_id"],
  ]) {
    assert.ok(sql.includes(`${column} uuid,`), `${column} remains optional`);
    const constraint = sql.slice(sql.indexOf(`CONSTRAINT ${fk}`));
    assert.match(
      constraint,
      new RegExp(`FOREIGN KEY \\(${column}, business_id\\)[\\s\\S]*?ON DELETE SET NULL \\(${deleteAction}\\)`),
    );
  }

  assert.match(sql, /FOREIGN KEY \(campaign_id, business_id\)[\s\S]*?ON DELETE CASCADE/);
  assert.match(sql, /FOREIGN KEY \(prospect_id, business_id\)[\s\S]*?ON DELETE CASCADE/);
});

test("App layout and every authenticated page gate rendering on access.ok before loading metadata or details", () => {
  const layoutSrc = fs.readFileSync(
    path.join(projectRoot, "src/app/(app)/layout.tsx"),
    "utf8",
  );
  assert.ok(layoutSrc.includes("context.access.ok && !context.schemaError"));
  assert.ok(layoutSrc.includes("authorized ? children : null"));

  for (const relPath of [
    "src/app/(app)/dashboard/page.tsx",
    "src/app/(app)/businesses/page.tsx",
    "src/app/(app)/businesses/[id]/page.tsx",
    "src/app/(app)/campaigns/page.tsx",
    "src/app/(app)/campaigns/[id]/page.tsx",
    "src/app/(app)/discover/page.tsx",
    "src/app/(app)/prospects/page.tsx",
    "src/app/(app)/outreach/page.tsx",
    "src/app/(app)/followups/page.tsx",
    "src/app/(app)/settings/page.tsx",
  ]) {
    const src = fs.readFileSync(path.join(projectRoot, relPath), "utf8");
    assert.ok(
      src.includes("if (!context.access.ok || context.schemaError)"),
      `Missing fail-closed gate in ${relPath}`,
    );
  }
});

test("Standalone codebase has zero dependencies on ClientWeb auth, database functions, or branding", () => {
  const sourceFiles = [
    ...walkFiles(path.join(projectRoot, "src")),
    path.join(projectRoot, "docs/migrations/001_sales_agent_standalone.sql"),
    path.join(projectRoot, ".env.example"),
    path.join(projectRoot, "package.json"),
  ];

  const forbiddenIdentifiers = [
    "platform_admins",
    "platform-admin",
    "PLATFORM_LEAD_ADMIN_USER_IDS",
    "is_platform_lead_admin",
    "demo_leads",
    "whatsapp_messages",
    "whatsapp_message_jobs",
    "customer_memory",
    "business_users",
    "clientweb.local",
    "clientweb_theme",
    "clientweb_active_business",
  ];

  for (const filePath of sourceFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    for (const token of forbiddenIdentifiers) {
      assert.equal(
        content.includes(token),
        false,
        `Forbidden ClientWeb dependency token "${token}" found in ${path.relative(projectRoot, filePath)}`,
      );
    }
  }
});

test("Autonomous execution migration 003 defines RLS-protected tables and .env.example hygiene", () => {
  const envExample = fs.readFileSync(
    path.join(projectRoot, ".env.example"),
    "utf8",
  );
  for (const requiredVar of [
    "NEXT_PUBLIC_SUPABASE_URL=",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY=",
    "SUPABASE_SERVICE_ROLE_KEY=",
    "SALES_AGENT_GROQ_API_KEY=",
    "SALES_AGENT_GROQ_MODEL=",
    "SALES_AGENT_TAVILY_API_KEY=",
    "SALES_AGENT_RESEND_API_KEY=",
    "SALES_AGENT_UNSUBSCRIBE_SECRET=",
    "SALES_AGENT_ADMIN_EMAILS=",
  ]) {
    assert.ok(envExample.includes(requiredVar), `Missing ${requiredVar} in .env.example`);
  }

  const sql003 = fs.readFileSync(
    path.join(projectRoot, "docs/migrations/003_autonomous_execution_platform.sql"),
    "utf8",
  );
  for (const table of [
    "sales_campaign_plans",
    "sales_agent_jobs",
    "sales_research_evidence",
    "sales_outreach_messages",
    "sales_outreach_events",
    "sales_conversation_replies",
    "sales_suppression_list",
    "sales_provider_usage",
    "sales_agent_logs",
  ]) {
    assert.ok(
      sql003.includes(`CREATE TABLE IF NOT EXISTS public.${table}`),
      `Missing table ${table} in migration 003`,
    );
  }
  assert.ok(sql003.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql003.includes("public.is_sales_admin()"));
  assert.ok(sql003.includes("REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated"));
  assert.equal(sql003.toLowerCase().includes("drop table"), false, "Migration 003 must be non-destructive");
});
