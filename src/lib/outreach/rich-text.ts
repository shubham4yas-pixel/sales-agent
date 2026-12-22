import { hasTrailingEmailSignOff, stripTrailingEmailSignOff } from "./email-format";

export const MAX_EMAIL_HTML_LENGTH = 20_000;

const VOID_TAGS = new Set(["br"]);
const DROP_WITH_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "noscript",
  "template",
  "svg",
  "math",
  "head",
  "title",
]);
const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "strong",
  "em",
  "u",
  "s",
  "ul",
  "ol",
  "li",
  "a",
]);
const TAG_ALIASES: Record<string, string> = {
  b: "strong",
  i: "em",
  del: "s",
  strike: "s",
};
const BLOCK_FALLBACK_TAGS = new Set(["div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote"]);
const ALLOWED_ALIGNMENTS = new Set(["left", "center", "right", "justify"]);
const URL_IN_TEXT_REGEX = /\b((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi;

function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

/**
 * Validates hyperlink URLs strictly for editor insertion and HTML email sanitization.
 * Only permits safe `http:`, `https:`, and `mailto:` URLs with no control characters
 * or embedded credentials.
 */
export function validateSafeEmailHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref).trim();
  if (!decoded || decoded.length > 2048) return null;
  if (/[\r\n\0\t<>]/.test(decoded)) return null;

  if (/^mailto:/i.test(decoded)) {
    const addrPart = decoded.slice(7).split("?")[0]?.trim() ?? "";
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/i.test(addrPart)) return null;
    return `mailto:${addrPart.toLowerCase()}`;
  }

  // Reject javascript:, data:, vbscript:, file:, protocol-relative //
  if (!/^https?:\/\//i.test(decoded)) return null;

  try {
    const parsed = new URL(decoded);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes user-entered URLs in the Link toolbar input:
 * - bare `example.com/demo` -> `https://example.com/demo`
 * - bare `hello@company.com` -> `mailto:hello@company.com`
 * - rejects unsafe schemes (`javascript:`, `data:`, etc.)
 */
export function normalizeUserLinkInput(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/i.test(trimmed)) {
    return validateSafeEmailHref(`mailto:${trimmed}`);
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return validateSafeEmailHref(trimmed);
  }
  return validateSafeEmailHref(`https://${trimmed}`);
}

type HtmlToken =
  | { type: "text"; value: string }
  | { type: "open"; tag: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: "close"; tag: string };

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = rawAttrs.length;
  while (i < len) {
    while (i < len && /\s/.test(rawAttrs[i])) i++;
    if (i >= len || rawAttrs[i] === "/") break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(rawAttrs[i])) i++;
    const name = rawAttrs.slice(nameStart, i).toLowerCase();
    while (i < len && /\s/.test(rawAttrs[i])) i++;
    let value = "";
    if (i < len && rawAttrs[i] === "=") {
      i++;
      while (i < len && /\s/.test(rawAttrs[i])) i++;
      if (i < len && (rawAttrs[i] === '"' || rawAttrs[i] === "'")) {
        const quote = rawAttrs[i++];
        const valStart = i;
        while (i < len && rawAttrs[i] !== quote) i++;
        value = rawAttrs.slice(valStart, i);
        if (i < len && rawAttrs[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrs[i])) i++;
        value = rawAttrs.slice(valStart, i);
      }
    }
    if (name && !(name in attrs)) {
      attrs[name] = value;
    }
  }
  return attrs;
}

/**
 * Deterministic state-machine HTML tokenizer (handles quoted attributes with `>`,
 * HTML comments, self-closing tags, and stray `<` characters without regex nesting).
 */
function tokenizeHtml(raw: string): HtmlToken[] {
  const tokens: HtmlToken[] = [];
  let i = 0;
  const len = raw.length;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      tokens.push({ type: "text", value: raw.slice(textStart, end) });
    }
  };

  while (i < len) {
    if (raw[i] !== "<") {
      i++;
      continue;
    }

    // HTML comment
    if (raw.startsWith("<!--", i)) {
      flushText(i);
      const endComment = raw.indexOf("-->", i + 4);
      i = endComment === -1 ? len : endComment + 3;
      textStart = i;
      continue;
    }

    // Closing tag
    const isClose = raw[i + 1] === "/";
    const nameStart = isClose ? i + 2 : i + 1;
    if (nameStart >= len || !/[a-zA-Z]/.test(raw[nameStart])) {
      i++;
      continue;
    }

    let j = nameStart;
    while (j < len && /[a-zA-Z0-9:-]/.test(raw[j])) j++;
    const tag = raw.slice(nameStart, j).toLowerCase();

    // Scan until unquoted `>`
    let quote: string | null = null;
    while (j < len) {
      const ch = raw[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        break;
      }
      j++;
    }

    if (j >= len) {
      // Unterminated tag; treat rest as literal text
      break;
    }

    flushText(i);
    const attrSlice = raw.slice(nameStart + tag.length, j);
    if (isClose) {
      tokens.push({ type: "close", tag });
    } else {
      const trimmedAttrs = attrSlice.trimEnd();
      const selfClosing = trimmedAttrs.endsWith("/");
      const cleanAttrSlice = selfClosing ? trimmedAttrs.slice(0, -1) : attrSlice;
      tokens.push({
        type: "open",
        tag,
        attrs: parseAttributes(cleanAttrSlice),
        selfClosing,
      });
    }

    i = j + 1;
    textStart = i;
  }

  flushText(len);
  return tokens;
}

function extractSafeTextAlign(attrs: Record<string, string>): string | null {
  const style = attrs.style ? decodeHtmlEntities(attrs.style) : "";
  if (style) {
    const match = style.match(/(?:^|;)\s*text-align\s*:\s*([a-z]+)\s*(?:;|$)/i);
    if (match) {
      const val = match[1].toLowerCase();
      if (ALLOWED_ALIGNMENTS.has(val)) return val === "left" ? null : val;
    }
  }
  const alignAttr = attrs.align ? decodeHtmlEntities(attrs.align).trim().toLowerCase() : "";
  if (alignAttr && ALLOWED_ALIGNMENTS.has(alignAttr)) {
    return alignAttr === "left" ? null : alignAttr;
  }
  return null;
}

/**
 * Strictly sanitizes rich-text email HTML using a deterministic tokenizer and
 * allowlist (`p`, `br`, `strong`, `em`, `u`, `s`, `ul`, `ol`, `li`, `a`).
 * Strips scripts, styles, iframes, images, event handlers, arbitrary CSS,
 * and unsafe URL schemes while keeping balanced, Gmail-ready HTML.
 */
export function sanitizeEmailHtml(rawHtml: string): string {
  if (!rawHtml || typeof rawHtml !== "string") return "";

  const tokens = tokenizeHtml(rawHtml.replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
  const out: string[] = [];
  const stack: Array<{ tag: string; emitted: boolean }> = [];
  let dropDepth = 0;
  let dropTag: string | null = null;

  const isInside = (tagName: string) => stack.some((s) => s.emitted && s.tag === tagName);

  for (const tok of tokens) {
    if (dropDepth > 0) {
      if (tok.type === "open" && tok.tag === dropTag && !tok.selfClosing) {
        dropDepth++;
      } else if (tok.type === "close" && tok.tag === dropTag) {
        dropDepth--;
        if (dropDepth === 0) dropTag = null;
      }
      continue;
    }

    if (tok.type === "text") {
      const decoded = decodeHtmlEntities(tok.value);
      out.push(escapeHtmlText(decoded));
      continue;
    }

    if (tok.type === "open") {
      if (DROP_WITH_CONTENT_TAGS.has(tok.tag)) {
        if (!tok.selfClosing) {
          dropDepth = 1;
          dropTag = tok.tag;
        }
        continue;
      }

      const rawMapped = TAG_ALIASES[tok.tag] ?? tok.tag;
      let mapped = rawMapped;
      if (!ALLOWED_TAGS.has(mapped) && BLOCK_FALLBACK_TAGS.has(mapped)) {
        mapped = isInside("p") || isInside("li") ? "" : "p";
      }

      if (!mapped || !ALLOWED_TAGS.has(mapped)) {
        if (!tok.selfClosing) {
          stack.push({ tag: tok.tag, emitted: false });
        }
        continue;
      }

      if (VOID_TAGS.has(mapped)) {
        out.push("<br>");
        continue;
      }

      if (mapped === "a") {
        const safeHref = tok.attrs.href ? validateSafeEmailHref(tok.attrs.href) : null;
        if (!safeHref) {
          if (!tok.selfClosing) stack.push({ tag: "a", emitted: false });
          continue;
        }
        out.push(
          `<a href="${escapeHtmlText(safeHref)}" target="_blank" rel="noopener noreferrer">`,
        );
        if (!tok.selfClosing) stack.push({ tag: "a", emitted: true });
        else out.push("</a>");
        continue;
      }

      if (mapped === "p" || mapped === "li") {
        const align = extractSafeTextAlign(tok.attrs);
        out.push(align ? `<${mapped} style="text-align: ${align};">` : `<${mapped}>`);
        if (!tok.selfClosing) stack.push({ tag: mapped, emitted: true });
        else out.push(`</${mapped}>`);
        continue;
      }

      out.push(`<${mapped}>`);
      if (!tok.selfClosing) stack.push({ tag: mapped, emitted: true });
      else out.push(`</${mapped}>`);
      continue;
    }

    // Closing tag
    const mapped = TAG_ALIASES[tok.tag] ?? tok.tag;
    if (VOID_TAGS.has(mapped)) continue;

    // Match closest open entry for either mapped tag or original fallback tag
    let matchIdx = -1;
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k].tag === mapped || stack[k].tag === tok.tag) {
        matchIdx = k;
        break;
      }
    }
    if (matchIdx === -1) {
      if (BLOCK_FALLBACK_TAGS.has(tok.tag) && (isInside("p") || isInside("li"))) {
        out.push("<br>");
      }
      continue;
    }

    while (stack.length > matchIdx) {
      const entry = stack.pop()!;
      if (entry.emitted) {
        out.push(`</${entry.tag}>`);
      }
    }
  }

  while (stack.length > 0) {
    const entry = stack.pop()!;
    if (entry.emitted) out.push(`</${entry.tag}>`);
  }

  // Strip trailing empty paragraphs created by ProseMirror TrailingNode / Enter presses
  let result = out.join("").trim();
  const trailingEmptyPara = /(?:<p(?:\s+style="text-align:\s*(?:left|center|right|justify);")?>(?:<br>|\s|&nbsp;)*<\/p>\s*)+$/i;
  result = result.replace(trailingEmptyPara, "").trim();
  return result;
}

function splitTrailingPunctuation(raw: string): { url: string; trailing: string } {
  let url = raw;
  let trailing = "";
  while (url.length > 0 && /[.,;:!?)'"\]]$/.test(url)) {
    const ch = url.slice(-1);
    if (ch === ")") {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes <= opens) break;
    }
    trailing = ch + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

/**
 * Converts a plain-text draft into clean, Tiptap-ready `<p>...</p>` HTML,
 * preserving paragraph spacing, line breaks, and auto-linking bare `http(s)` / `www.` URLs.
 */
export function plainTextToEmailHtml(plainText: string): string {
  const normalized = plainText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!normalized) return "<p></p>";

  const paragraphs = normalized.split(/\n{2,}/).map((para) => {
    const lines = para.split("\n").map((line) => {
      let out = "";
      let lastIndex = 0;
      URL_IN_TEXT_REGEX.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = URL_IN_TEXT_REGEX.exec(line)) !== null) {
        const start = match.index;
        const rawMatched = match[1];
        out += escapeHtmlText(line.slice(lastIndex, start));
        const { url, trailing } = splitTrailingPunctuation(rawMatched);
        const candidateHref = /^www\./i.test(url) ? `https://${url}` : url;
        const safeHref = validateSafeEmailHref(candidateHref);
        if (safeHref) {
          out += `<a href="${escapeHtmlText(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtmlText(url)}</a>${escapeHtmlText(trailing)}`;
        } else {
          out += escapeHtmlText(rawMatched);
        }
        lastIndex = start + rawMatched.length;
      }
      out += escapeHtmlText(line.slice(lastIndex));
      return out;
    });
    return `<p>${lines.join("<br>")}</p>`;
  });

  return paragraphs.join("");
}

/**
 * Converts sanitized email HTML into readable plain text for the `text/plain` MIME part
 * and `sales_outreach_drafts.body` (preserving paragraphs, line breaks, bullet/numbered lists,
 * and distinct link URLs).
 */
export function emailHtmlToPlainText(rawHtml: string): string {
  const sanitized = sanitizeEmailHtml(rawHtml);
  if (!sanitized) return "";

  const tokens = tokenizeHtml(sanitized);
  const parts: string[] = [];
  const listStack: Array<{ type: "ul" | "ol"; index: number }> = [];
  let inAnchor = false;
  let anchorHref: string | null = null;
  let anchorTextParts: string[] = [];
  let insideListItemParagraph = false;

  const appendText = (chunk: string) => {
    if (inAnchor) {
      anchorTextParts.push(chunk);
    } else {
      parts.push(chunk);
    }
  };

  for (const tok of tokens) {
    if (tok.type === "text") {
      appendText(decodeHtmlEntities(tok.value));
      continue;
    }

    if (tok.type === "open") {
      if (tok.tag === "br") {
        appendText("\n");
      } else if (tok.tag === "ul" || tok.tag === "ol") {
        if (listStack.length === 0 && parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
          parts.push("\n");
        }
        listStack.push({ type: tok.tag, index: 0 });
      } else if (tok.tag === "li") {
        const current = listStack[listStack.length - 1];
        const indent = "  ".repeat(Math.max(0, listStack.length - 1));
        if (parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
          parts.push("\n");
        }
        if (current && current.type === "ol") {
          current.index += 1;
          parts.push(`${indent}${current.index}. `);
        } else {
          parts.push(`${indent}• `);
        }
        insideListItemParagraph = false;
      } else if (tok.tag === "p") {
        if (listStack.length > 0) {
          if (insideListItemParagraph) {
            parts.push("\n");
          }
          insideListItemParagraph = true;
        } else if (parts.length > 0 && !parts[parts.length - 1].endsWith("\n\n")) {
          parts.push(parts[parts.length - 1].endsWith("\n") ? "\n" : "\n\n");
        }
      } else if (tok.tag === "a") {
        inAnchor = true;
        anchorHref = tok.attrs.href ? validateSafeEmailHref(tok.attrs.href) : null;
        anchorTextParts = [];
      }
      continue;
    }

    // Close tag
    if (tok.tag === "a" && inAnchor) {
      const label = anchorTextParts.join("").replace(/\s+/g, " ").trim();
      const href = anchorHref;
      inAnchor = false;
      anchorHref = null;
      anchorTextParts = [];
      if (!href) {
        parts.push(label);
      } else if (/^mailto:/i.test(href)) {
        const addr = href.slice(7);
        parts.push(label && label.toLowerCase() !== addr.toLowerCase() ? `${label} (${addr})` : addr);
      } else {
        const normLabel = label.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
        const normHref = href.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "").toLowerCase();
        if (!label || normLabel === normHref) {
          parts.push(label || href);
        } else {
          parts.push(`${label} (${href})`);
        }
      }
    } else if (tok.tag === "li") {
      if (parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
        parts.push("\n");
      }
      insideListItemParagraph = false;
    } else if (tok.tag === "ul" || tok.tag === "ol") {
      listStack.pop();
      if (listStack.length === 0 && parts.length > 0 && !parts[parts.length - 1].endsWith("\n\n")) {
        parts.push("\n");
      }
    } else if (tok.tag === "p" && listStack.length === 0) {
      if (parts.length > 0 && !parts[parts.length - 1].endsWith("\n")) {
        parts.push("\n\n");
      }
    }
  }

  return parts
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Checks whether sanitized HTML contains explicit rich-text formatting beyond
 * bare paragraphs and line breaks.
 */
export function hasRichEmailMarkup(sanitizedHtml: string): boolean {
  return /<(?:strong|em|u|s|ul|ol|li|a)\b|style="text-align:/i.test(sanitizedHtml);
}

/**
 * Removes trailing sign-off paragraphs from rich-text HTML while preserving all
 * formatting in the substantive paragraphs and lists above.
 */
export function stripTrailingSignOffFromHtml(
  rawHtml: string,
  senderBusinessName?: string | null,
): string {
  const sanitized = sanitizeEmailHtml(rawHtml);
  if (!sanitized) return "";

  const plain = emailHtmlToPlainText(sanitized);
  if (!hasTrailingEmailSignOff(plain, senderBusinessName)) {
    return sanitized;
  }

  // Extract top-level `<p>...</p>` blocks from the end when safe
  const paraRegex = /<p(?:\s+style="text-align:\s*(?:left|center|right|justify);")?>([\s\S]*?)<\/p>/gi;
  const blocks: Array<{ start: number; end: number; html: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = paraRegex.exec(sanitized)) !== null) {
    blocks.push({ start: match.index, end: match.index + match[0].length, html: match[0] });
  }

  let cutEnd = sanitized.length;
  for (let idx = blocks.length - 1; idx >= 1; idx--) {
    const blk = blocks[idx];
    // Only strip contiguous blocks at the very tail of the document
    if (sanitized.slice(blk.end, cutEnd).trim().length > 0) break;
    const blockPlain = emailHtmlToPlainText(blk.html).trim();
    if (!blockPlain) {
      cutEnd = blk.start;
      continue;
    }
    // Check with a sentinel prefix so `stripTrailingEmailSignOff` evaluates single-line blocks too
    const sentinel = "__sa_keep_line__";
    const evalStripped = stripTrailingEmailSignOff(
      `${sentinel}\n\n${blockPlain}`,
      senderBusinessName,
    ).trim();
    if (evalStripped === sentinel) {
      cutEnd = blk.start;
      continue;
    }
    break;
  }

  const trimmedHtml = sanitized.slice(0, cutEnd).trim();
  // Also handle trailing `<br>Best regards,<br>ClientWeb` inside the last `<p>`
  const finalPlain = emailHtmlToPlainText(trimmedHtml);
  if (hasTrailingEmailSignOff(finalPlain, senderBusinessName) && blocks.length > 0) {
    const lastOpen = trimmedHtml.lastIndexOf("<p");
    const lastClose = trimmedHtml.lastIndexOf("</p>");
    if (lastOpen !== -1 && lastClose > lastOpen) {
      const tagEnd = trimmedHtml.indexOf(">", lastOpen);
      const inner = trimmedHtml.slice(tagEnd + 1, lastClose);
      const lineParts = inner.split(/<br\s*\/?>/i);
      const innerPlainLines = lineParts.map((part) => emailHtmlToPlainText(`<p>${part}</p>`));
      const keptPlain = stripTrailingEmailSignOff(innerPlainLines.join("\n"), senderBusinessName);
      const keptCount = keptPlain ? keptPlain.split("\n").length : 0;
      if (keptCount > 0 && keptCount < lineParts.length) {
        const keptInner = lineParts.slice(0, keptCount).join("<br>");
        return `${trimmedHtml.slice(0, tagEnd + 1)}${keptInner}</p>`.trim();
      }
    }
  }

  return trimmedHtml;
}

/**
 * Adds clean Gmail/Outlook-compatible inline CSS styles to sanitized rich-text HTML
 * and optionally rewrites external `<a href="...">` targets (e.g. for click tracking).
 */
export function prepareEmailHtmlForDelivery(
  rawHtml: string,
  options?: {
    rewriteHref?: (safeHref: string) => string | null;
  },
): { htmlBody: string; linksTracked: number } {
  const sanitized = sanitizeEmailHtml(rawHtml);
  if (!sanitized) return { htmlBody: "", linksTracked: 0 };

  const tokens = tokenizeHtml(sanitized);
  const out: string[] = [];
  let listDepth = 0;
  let linksTracked = 0;

  for (const tok of tokens) {
    if (tok.type === "text") {
      out.push(escapeHtmlText(decodeHtmlEntities(tok.value)));
      continue;
    }

    if (tok.type === "open") {
      if (tok.tag === "br") {
        out.push("<br>");
      } else if (tok.tag === "p") {
        const align = extractSafeTextAlign(tok.attrs);
        const margin = listDepth > 0 ? "0 0 4px 0" : "0 0 12px 0";
        const alignCss = align ? `text-align:${align};` : "";
        out.push(`<p style="margin:${margin};${alignCss}">`);
      } else if (tok.tag === "ul" || tok.tag === "ol") {
        listDepth++;
        out.push(`<${tok.tag} style="margin:0 0 12px 0;padding-left:24px;">`);
      } else if (tok.tag === "li") {
        const align = extractSafeTextAlign(tok.attrs);
        const alignCss = align ? `text-align:${align};` : "";
        out.push(`<li style="margin:0 0 4px 0;${alignCss}">`);
      } else if (tok.tag === "a") {
        const safeHref = tok.attrs.href ? validateSafeEmailHref(tok.attrs.href) : null;
        if (!safeHref) {
          out.push("<a>");
          continue;
        }
        const rewritten = options?.rewriteHref ? options.rewriteHref(safeHref) : null;
        if (rewritten) linksTracked++;
        const finalHref = rewritten ?? safeHref;
        out.push(
          `<a href="${escapeHtmlText(finalHref)}" target="_blank" rel="noopener noreferrer" style="color:#4f46e5;text-decoration:underline;">`,
        );
      } else if (tok.tag === "u") {
        out.push(`<u style="text-decoration:underline;">`);
      } else if (tok.tag === "s") {
        out.push(`<s style="text-decoration:line-through;">`);
      } else {
        out.push(`<${tok.tag}>`);
      }
      continue;
    }

    if (tok.tag === "ul" || tok.tag === "ol") {
      listDepth = Math.max(0, listDepth - 1);
    }
    out.push(`</${tok.tag}>`);
  }

  return { htmlBody: out.join(""), linksTracked };
}
