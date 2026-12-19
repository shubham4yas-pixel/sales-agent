export const LINKEDIN_CONNECTION_NOTE_MAX_CHARS = 300;

export interface LinkedInWorkflowReadiness {
  mode: "compliant_manual_assisted";
  directMessagingPermitted: false;
  reason: string;
}

export function getLinkedInWorkflowReadiness(): LinkedInWorkflowReadiness {
  return {
    mode: "compliant_manual_assisted",
    directMessagingPermitted: false,
    reason:
      "Direct automated cold DMs/connection requests violate LinkedIn terms without approved partner API access. SalesAgent prepares approved messages, validates character limits, links directly to the public profile, and logs manual sends.",
  };
}

export function validateLinkedInProfileUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function checkLinkedInDraftConstraints(input: {
  body: string;
  isConnectionNote: boolean;
}): { ok: boolean; warnings: string[] } {
  const warnings: string[] = [];
  if (input.isConnectionNote && input.body.length > LINKEDIN_CONNECTION_NOTE_MAX_CHARS) {
    warnings.push(
      `Connection note is ${input.body.length} characters (LinkedIn limit is ${LINKEDIN_CONNECTION_NOTE_MAX_CHARS}).`,
    );
  }
  if (!input.body.trim()) {
    warnings.push("Message body is empty.");
  }
  return { ok: warnings.length === 0, warnings };
}
