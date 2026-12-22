export const NO_SIGNATURE_PROMPT_RULE =
  "Write a natural, professional and personalised email body. Do not append a sign-off, complimentary closing, sender name, job title, company name or email signature. The connected Gmail account automatically appends the sender's configured signature. End the message naturally after its final substantive sentence.";

const EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/i;

const CLOSING_LINE_REGEX =
  /^(?:best(?:\s+regards|\s+wishes)?|warm(?:\s+regards|\s+wishes)?|kind(?:\s+regards|\s+wishes)?|many\s+thanks|thanks(?:\s+and\s+regards|\s+a\s+lot|\s+so\s+much|\s+again)?|thank\s+you(?:\s+and\s+regards|\s+so\s+much)?|regards|with\s+regards|sincerely|yours\s+(?:sincerely|truly|faithfully)|cheers|all\s+the\s+best|talk\s+soon|speak\s+soon|looking\s+forward(?:\s+to\s+hearing\s+from\s+you)?|respectfully|cordially|warmly|have\s+a\s+(?:great|good)\s+(?:day|week|one))[,.!:\s]*$/i;

const GENERIC_SENDER_LINE_REGEX =
  /^(?:the\s+)?(?:team|sales\s+team|growth\s+team|founders?|founder\s*(?:&|and)\s*ceo|ceo|director|clientweb(?:\s+team)?|\[(?:your\s+name|name|sender|company|title|phone|email)\]|<[^>]+>)[,.!:\s]*$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isLikelySignOffTailLine(line: string, extraSenderTokens: string[]): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^-{2,}$/.test(trimmed)) return true;
  if (CLOSING_LINE_REGEX.test(trimmed)) return true;
  if (GENERIC_SENDER_LINE_REGEX.test(trimmed)) return true;

  const lower = trimmed.toLowerCase().replace(/[,.!|]+$/g, "").trim();
  for (const token of extraSenderTokens) {
    const clean = token.trim().toLowerCase();
    if (clean.length < 3) continue;
    if (
      lower === clean ||
      lower === `${clean} team` ||
      lower === `the ${clean} team` ||
      lower === `team ${clean}` ||
      new RegExp(`^(?:[a-z][a-z.'-]+\\s+){0,3}${escapeRegExp(clean)}$`, "i").test(lower)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Detects whether an email body currently ends with a complimentary closing,
 * sign-off, or company/sender signature line.
 */
export function hasTrailingEmailSignOff(
  body: string,
  senderBusinessName?: string | null,
): boolean {
  const stripped = stripTrailingEmailSignOff(body, senderBusinessName);
  return stripped.trim() !== body.replace(/\r\n/g, "\n").trim();
}

/**
 * Deterministically removes trailing complimentary closings, sign-offs, sender names,
 * placeholder tokens, and company names from AI-generated email bodies so the
 * connected Gmail account's configured signature is never duplicated or preceded
 * by redundant "Best regards, ClientWeb" lines.
 * Preserves all substantive paragraphs and internal formatting intact.
 */
export function stripTrailingEmailSignOff(
  body: string,
  senderBusinessName?: string | null,
): string {
  const normalized = body.replace(/\r\n/g, "\n").trimEnd();
  if (!normalized) return "";

  const extraTokens = ["clientweb"];
  if (senderBusinessName?.trim()) {
    extraTokens.push(senderBusinessName.trim());
  }

  const lines = normalized.split("\n");
  let end = lines.length;

  // Walk backward inspecting up to the last 6 non-empty lines only when they form a sign-off block
  let removedSignOff = false;
  let inspected = 0;

  while (end > 1 && inspected < 7) {
    const candidate = lines[end - 1].trim();
    if (!candidate) {
      end--;
      continue;
    }
    inspected++;

    // Recognize exact closing phrase directly
    if (CLOSING_LINE_REGEX.test(candidate) || /^-{2,}$/.test(candidate)) {
      end--;
      removedSignOff = true;
      continue;
    }

    // Recognize standalone sender/company line ONLY at the very end OR right next to a sign-off
    if (isLikelySignOffTailLine(candidate, extraTokens)) {
      // Avoid stripping a legitimate sentence ending in a period if it's long
      if (candidate.length > 48 && /[.?!]$/.test(candidate) && !CLOSING_LINE_REGEX.test(candidate)) {
        break;
      }
      end--;
      removedSignOff = true;
      continue;
    }

    // Handle "Best, Shubham" or "Regards, ClientWeb" on a single line
    const inlineClosingMatch = candidate.match(
      /^(?:best(?:\s+regards|\s+wishes)?|warm(?:\s+regards)?|kind(?:\s+regards)?|thanks(?:\s+and\s+regards)?|regards|sincerely|cheers)[,!]+\s+[a-z][a-z\s.'|&/-]{0,40}$/i,
    );
    if (inlineClosingMatch && !candidate.includes("?")) {
      end--;
      removedSignOff = true;
      continue;
    }

    // Handle a bare 1-3 word person name immediately ABOVE a company name (only if we already popped a company/sender line!)
    if (
      removedSignOff &&
      inspected <= 3 &&
      /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}$/.test(candidate) &&
      candidate.length <= 36
    ) {
      const prevLine = lines[end - 2]?.trim() ?? "";
      if (!prevLine || CLOSING_LINE_REGEX.test(prevLine) || /^-{2,}$/.test(prevLine)) {
        end--;
        continue;
      }
    }

    break;
  }

  return lines.slice(0, end).join("\n").trimEnd();
}

/**
 * Parses and validates comma/semicolon/newline-separated email addresses (To/CC/BCC).
 * Protects against CRLF injection, invalid syntax, and duplicates.
 */
export function parseEmailAddressList(
  raw: string | string[] | null | undefined,
  maxCount = 10,
): { emails: string[]; invalid: string[] } {
  if (!raw) return { emails: [], invalid: [] };
  const tokens = Array.isArray(raw)
    ? raw
    : raw
        .replace(/[\r\n\0]+/g, ",")
        .split(/[;,]+/);

  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    const clean = token.replace(/[\r\n\0]+/g, "").trim().toLowerCase();
    if (!clean) continue;
    // Allow "Display Name <email@domain.com>" input cleanly
    const angle = clean.match(/<([^>\s]+@[^>\s]+)>/);
    const addr = angle ? angle[1] : clean;
    if (!EMAIL_PATTERN.test(addr) || addr.length > 254) {
      invalid.push(clean);
      continue;
    }
    if (!seen.has(addr) && emails.length < maxCount) {
      seen.add(addr);
      emails.push(addr);
    }
  }

  return { emails, invalid };
}

export function normalizeEditableEmailBody(body: string): string {
  return body.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}
