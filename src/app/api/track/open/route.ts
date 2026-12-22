import { NextRequest, NextResponse } from "next/server";
import {
  classifyTrackingRequest,
  recordEmailTrackingEvent,
  TRACKING_PIXEL_GIF,
  verifyTrackingToken,
} from "@/lib/outreach/tracking";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

const PIXEL_HEADERS = {
  "Content-Type": "image/gif",
  "Content-Length": String(TRACKING_PIXEL_GIF.length),
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
} as const;

/**
 * Public 1x1 transparent GIF open-tracking endpoint.
 * Security & privacy:
 *   - Always returns a valid 1x1 GIF so mail clients never show broken image icons
 *     and never leak token validity or suppression status.
 *   - Rejects invalid/tampered/expired tokens silently (no DB write).
 *   - Never stores raw IP addresses or full User-Agent fingerprints.
 *   - Separates Apple MPP / security scanners / image proxies from likely-human opens.
 *   - Respects opt-out/suppression list (skips tracking writes for suppressed prospects).
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t");
  if (!token) {
    return new NextResponse(TRACKING_PIXEL_GIF, { status: 200, headers: PIXEL_HEADERS });
  }

  const verified = verifyTrackingToken(token, "o");
  if (!verified) {
    return new NextResponse(TRACKING_PIXEL_GIF, { status: 200, headers: PIXEL_HEADERS });
  }

  const classification = classifyTrackingRequest({
    userAgent: request.headers.get("user-agent"),
    sentAtUnix: verified.iat,
    kind: "open",
    purposeHeader:
      request.headers.get("purpose") ??
      request.headers.get("x-purpose") ??
      request.headers.get("sec-purpose"),
  });

  const eventType = classification.isAutomated
    ? "opened_automated"
    : classification.isProxy
      ? "opened_proxy"
      : "opened";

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
    });
  } catch {
    // Non-fatal: always serve the 1x1 pixel cleanly
  }

  return new NextResponse(TRACKING_PIXEL_GIF, { status: 200, headers: PIXEL_HEADERS });
}
