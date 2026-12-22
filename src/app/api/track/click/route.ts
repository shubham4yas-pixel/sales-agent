import { NextRequest, NextResponse } from "next/server";
import {
  classifyTrackingRequest,
  recordEmailTrackingEvent,
  verifyTrackingToken,
} from "@/lib/outreach/tracking";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const NO_STORE = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;

/**
 * Public HMAC-signed click-tracking redirect endpoint.
 * Security & privacy:
 *   - Destination URL is strictly inside the HMAC-signed token (never an unsigned query param).
 *   - Invalid, expired, tampered, or unsafe URLs return 403 (zero open-redirect risk).
 *   - Unsubscribe links are NEVER routed through click tracking.
 *   - Distinguishes security link-scanners/prefetchers from likely-human clicks.
 *   - Respects opt-out/suppression list (skips analytics write; still redirects safely).
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t");
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Missing tracking token." },
      { status: 400, headers: NO_STORE },
    );
  }

  const verified = verifyTrackingToken(token, "c");
  if (!verified || !verified.u) {
    return NextResponse.json(
      { ok: false, error: "Invalid or expired tracking link." },
      { status: 403, headers: NO_STORE },
    );
  }

  const classification = classifyTrackingRequest({
    userAgent: request.headers.get("user-agent"),
    sentAtUnix: verified.iat,
    kind: "click",
    purposeHeader:
      request.headers.get("purpose") ??
      request.headers.get("x-purpose") ??
      request.headers.get("sec-purpose"),
  });

  const eventType = classification.isAutomated ? "clicked_scanner" : "clicked";

  try {
    const admin = getSupabaseAdminClient();
    await recordEmailTrackingEvent(admin, {
      businessId: verified.bid,
      campaignId: verified.cid,
      prospectId: verified.pid,
      draftId: verified.did,
      trackingId: verified.tid,
      eventType,
      clientCategory: classification.category,
      isAutomated: classification.isAutomated,
      isProxy: classification.isProxy,
      label: classification.label,
      explanation: classification.explanation,
      targetUrl: verified.u,
      linkId: verified.lid ?? null,
    });
  } catch {
    // Non-fatal: always complete the redirect to the signed destination URL
  }

  return NextResponse.redirect(verified.u, { status: 302, headers: NO_STORE });
}
