/**
 * Strict relative-path sanitization for internal navigation redirects.
 * Rejects external URLs, protocol-relative URLs, backslashes, and control characters.
 */
export function sanitizeRelativePath(
  value: unknown,
  fallback = "/dashboard",
): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  if (!trimmed || !trimmed.startsWith("/")) {
    return fallback;
  }

  if (
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /%5c/i.test(trimmed) ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(trimmed, "https://sales-agent.local");
    if (parsed.origin !== "https://sales-agent.local") {
      return fallback;
    }
    if (
      !parsed.pathname.startsWith("/") ||
      parsed.pathname.startsWith("//") ||
      parsed.pathname.includes("\\")
    ) {
      return fallback;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
