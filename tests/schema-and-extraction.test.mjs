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

test("Standalone project excludes phase 3-7 feature endpoints and preserves .env.example hygiene", () => {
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
    "SALES_AGENT_ADMIN_EMAILS=",
  ]) {
    assert.ok(envExample.includes(requiredVar), `Missing ${requiredVar} in .env.example`);
  }

  // Ensure scope stops at foundation routes only
  for (const deferredRoute of ["discover", "prospects", "research", "outreach", "followups", "analytics"]) {
    assert.equal(
      fs.existsSync(path.join(projectRoot, "src/app/(app)", deferredRoute)),
      false,
      `Deferred route /${deferredRoute} must not be implemented in standalone foundation`,
    );
  }
});
