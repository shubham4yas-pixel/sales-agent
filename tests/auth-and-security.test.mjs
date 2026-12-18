import test from "node:test";
import assert from "node:assert/strict";

const { sanitizeRelativePath } = await import("@/lib/security/redirect");
const { evaluateRouteProtection, isPublicPath } = await import(
  "@/lib/supabase/proxy"
);
const {
  parseSalesAgentAdminEmails,
  isAllowlistedSalesAdminEmail,
  verifySalesAgentAdminAccess,
} = await import("@/lib/auth/admin");
const { getBusinessDetail } = await import("@/lib/data/businesses");
const { getCampaignDetail } = await import("@/lib/data/campaigns");
const { checkAppHealth } = await import("@/lib/server/health");
const { getSalesAgentRuntimeSummary, getSalesAgentTavilyApiKey } = await import(
  "@/lib/config/env"
);

test("sanitizeRelativePath blocks external, protocol-relative, and control characters", () => {
  assert.equal(sanitizeRelativePath("/businesses/123"), "/businesses/123");
  assert.equal(sanitizeRelativePath("https://evil.example/steal"), "/dashboard");
  assert.equal(sanitizeRelativePath("//evil.example"), "/dashboard");
  assert.equal(sanitizeRelativePath("/%5cevil"), "/dashboard");
  assert.equal(sanitizeRelativePath("relative"), "/dashboard");
});

test("Route protection enforces authentication across private UI and API routes", () => {
  assert.equal(isPublicPath("/login"), true);
  assert.equal(isPublicPath("/auth/callback"), true);
  assert.equal(isPublicPath("/api/health"), true);
  assert.equal(isPublicPath("/dashboard"), false);
  assert.equal(isPublicPath("/businesses"), false);
  assert.equal(isPublicPath("/campaigns"), false);
  assert.equal(isPublicPath("/discover"), false);
  assert.equal(isPublicPath("/prospects"), false);
  assert.equal(isPublicPath("/api/discovery/jobs"), false);
  assert.equal(isPublicPath("/settings"), false);

  assert.deepEqual(
    evaluateRouteProtection({
      pathname: "/businesses",
      search: "?filter=active",
      method: "GET",
      isAuthenticated: false,
    }),
    {
      action: "redirect",
      location: "/login?next=%2Fbusinesses%3Ffilter%3Dactive",
    },
  );

  assert.deepEqual(
    evaluateRouteProtection({
      pathname: "/api/private-test",
      search: "",
      method: "POST",
      isAuthenticated: false,
    }),
    { action: "unauthorized_api" },
  );

  assert.deepEqual(
    evaluateRouteProtection({
      pathname: "/login",
      search: "",
      method: "GET",
      isAuthenticated: true,
    }),
    { action: "redirect", location: "/dashboard" },
  );
});

test("SALES_AGENT_ADMIN_EMAILS fails closed when missing, empty, or malformed", () => {
  assert.deepEqual(parseSalesAgentAdminEmails(undefined), {
    configured: false,
    allowedEmails: new Set(),
  });
  assert.deepEqual(parseSalesAgentAdminEmails("   "), {
    configured: false,
    allowedEmails: new Set(),
  });
  assert.deepEqual(parseSalesAgentAdminEmails("not-an-email"), {
    configured: false,
    allowedEmails: new Set(),
  });

  const parsed = parseSalesAgentAdminEmails("Founder@Example.com, ops@example.com");
  assert.equal(parsed.configured, true);
  assert.equal(parsed.allowedEmails.has("founder@example.com"), true);
  assert.equal(parsed.allowedEmails.has("ops@example.com"), true);

  assert.equal(
    isAllowlistedSalesAdminEmail("founder@example.com", false, "founder@example.com"),
    false,
  );
  assert.equal(
    isAllowlistedSalesAdminEmail("intruder@example.com", true, "founder@example.com"),
    false,
  );
  assert.equal(
    isAllowlistedSalesAdminEmail("Founder@Example.com", true, "founder@example.com"),
    true,
  );
});

test("verifySalesAgentAdminAccess enforces both allowlist and sales_admins DB predicate", async () => {
  const allowlist = "founder@salesagent.test";

  const unauth = await verifySalesAgentAdminAccess({
    rawAllowlist: allowlist,
    getAuthenticatedUser: async () => null,
  });
  assert.equal(unauth.ok, false);
  assert.equal(unauth.reason, "unauthenticated");
  assert.equal(unauth.status, 401);

  const nonAdminEmail = await verifySalesAgentAdminAccess({
    rawAllowlist: allowlist,
    getAuthenticatedUser: async () => ({
      id: "22222222-2222-4222-8222-222222222222",
      email: "user@other.test",
      emailConfirmed: true,
    }),
  });
  assert.equal(nonAdminEmail.ok, false);
  assert.equal(nonAdminEmail.reason, "forbidden");
  assert.equal(nonAdminEmail.status, 403);

  const rejectedByDb = await verifySalesAgentAdminAccess({
    rawAllowlist: allowlist,
    getAuthenticatedUser: async () => ({
      id: "11111111-1111-4111-8111-111111111111",
      email: "founder@salesagent.test",
      emailConfirmed: true,
    }),
    checkDbSalesAdmin: async () => ({ isAdmin: false }),
  });
  assert.equal(rejectedByDb.ok, false);
  assert.equal(rejectedByDb.reason, "forbidden");

  const missingSchema = await verifySalesAgentAdminAccess({
    rawAllowlist: allowlist,
    getAuthenticatedUser: async () => ({
      id: "11111111-1111-4111-8111-111111111111",
      email: "founder@salesagent.test",
      emailConfirmed: true,
    }),
    checkDbSalesAdmin: async () => ({
      isAdmin: false,
      errorCode: "PGRST202",
      errorMessage: "Could not find the function public.is_sales_admin",
    }),
  });
  assert.equal(missingSchema.ok, false);
  assert.equal(missingSchema.reason, "schema_not_ready");
  assert.equal(missingSchema.status, 503);

  const allowed = await verifySalesAgentAdminAccess({
    rawAllowlist: allowlist,
    getAuthenticatedUser: async () => ({
      id: "11111111-1111-4111-8111-111111111111",
      email: "founder@salesagent.test",
      emailConfirmed: true,
    }),
    checkDbSalesAdmin: async () => ({ isAdmin: true }),
  });
  assert.equal(allowed.ok, true);
});

test("Health report and runtime summary never leak credentials or enable auto-send", async () => {
  const unconfigured = await checkAppHealth({
    getEnv: () => ({ url: "", anonKey: "", isConfigured: false }),
  });
  assert.equal(unconfigured.ok, false);
  assert.equal(unconfigured.checks.supabase, "unconfigured");

  const healthy = await checkAppHealth({
    getEnv: () => ({
      url: "https://example.supabase.co",
      anonKey: "anon-key",
      isConfigured: true,
    }),
    fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  });
  assert.equal(healthy.ok, true);
  assert.equal(healthy.service, "sales-agent");

  const summary = getSalesAgentRuntimeSummary();
  assert.equal(summary.autoSendEnabled, false);
  assert.equal(summary.tavilyConfigured, getSalesAgentTavilyApiKey() !== null);
  assert.equal(summary.externalSearchConfigured, summary.tavilyConfigured);
});

test("verifySalesAgentAdminAccess only treats missing-schema codes as schema_not_ready", async () => {
  const unexpectedRpcFailure = await verifySalesAgentAdminAccess({
    rawAllowlist: "founder@salesagent.test",
    getAuthenticatedUser: async () => ({
      id: "11111111-1111-4111-8111-111111111111",
      email: "founder@salesagent.test",
      emailConfirmed: true,
    }),
    checkDbSalesAdmin: async () => ({
      isAdmin: false,
      errorCode: "42501",
      errorMessage: "permission denied for function is_sales_admin",
    }),
  });

  assert.equal(unexpectedRpcFailure.ok, false);
  assert.equal(unexpectedRpcFailure.reason, "forbidden");
  assert.equal(unexpectedRpcFailure.status, 403);
});

test("getBusinessDetail and getCampaignDetail reject unauthorized callers before querying", async () => {
  let bizQueried = false;
  const bizRes = await getBusinessDetail("11111111-1111-4111-8111-111111111111", {
    verifyAdmin: async () => ({
      ok: false,
      reason: "forbidden",
      status: 403,
      message: "Access denied.",
    }),
    fetchDetail: async () => {
      bizQueried = true;
      return { business: null, campaigns: [], error: null };
    },
  });
  assert.equal(bizQueried, false);
  assert.equal(bizRes.business, null);
  assert.equal(bizRes.error, "Access denied.");

  let campQueried = false;
  const campRes = await getCampaignDetail("22222222-2222-4222-8222-222222222222", {
    verifyAdmin: async () => ({
      ok: false,
      reason: "forbidden",
      status: 403,
      message: "Access denied.",
    }),
    fetchDetail: async () => {
      campQueried = true;
      return { campaign: null, business: null, error: null };
    },
  });
  assert.equal(campQueried, false);
  assert.equal(campRes.campaign, null);
  assert.equal(campRes.error, "Access denied.");
});
