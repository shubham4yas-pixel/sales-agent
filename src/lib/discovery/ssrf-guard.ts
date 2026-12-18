import { lookup } from "node:dns/promises";
import net from "node:net";

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsResolver = (hostname: string) => Promise<DnsLookupAddress[]>;

export type UrlValidationResult =
  | {
      ok: true;
      url: URL;
      hostname: string;
      resolvedAddresses: string[];
    }
  | {
      ok: false;
      reason: string;
    };

const RESTRICTED_SOCIAL_DOMAINS = [
  "linkedin.com",
  "instagram.com",
  "facebook.com",
  "fb.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
] as const;

const DISALLOWED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
] as const;

const DISALLOWED_EXACT_HOSTS = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
]);

function stripIpv6BracketsAndZone(rawHost: string): { ip: string; hasZone: boolean } {
  let clean = rawHost.trim().toLowerCase();
  if (clean.startsWith("[") && clean.endsWith("]")) {
    clean = clean.slice(1, -1);
  }
  const zoneIndex = clean.indexOf("%");
  if (zoneIndex !== -1) {
    return { ip: clean.slice(0, zoneIndex), hasZone: true };
  }
  return { ip: clean, hasZone: false };
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (net.isIPv4(ip) === false) return null;
  const parts = ip.split(".").map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((part) => Number.isNaN(part) || part < 0 || part > 255)) {
    return null;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

export function isDisallowedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  // 0.0.0.0/8 (Current network)
  if (a === 0) return true;
  // 10.0.0.0/8 (Private)
  if (a === 10) return true;
  // 100.64.0.0/10 (Carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (Loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (Link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (Private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 0 && c === 2) return true;
  // 192.168.0.0/16 (Private)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (a === 198 && b === 51 && c === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (a === 203 && b === 113) return true;
  // 224.0.0.0/4 (Multicast) and 240.0.0.0/4 (Reserved / Broadcast)
  if (a >= 224) return true;

  return false;
}

function expandIpv6Hextets(ip: string): number[] | null {
  if (!net.isIPv6(ip)) return null;

  // Handle dotted quad suffix (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  let working = ip.toLowerCase();
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.slice(lastColon + 1).includes(".")) {
    const ipv4Part = working.slice(lastColon + 1);
    const octets = parseIpv4Octets(ipv4Part);
    if (!octets) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const sides = working.split("::");
  if (sides.length > 2) return null;

  const leftParts = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const rightParts = sides.length === 2 && sides[1] ? sides[1].split(":").filter(Boolean) : [];

  const totalExplicit = leftParts.length + rightParts.length;
  if (sides.length === 1 && totalExplicit !== 8) return null;
  if (sides.length === 2 && totalExplicit >= 8) return null;

  const missingZeros = sides.length === 2 ? 8 - totalExplicit : 0;
  const fullParts = [
    ...leftParts,
    ...Array.from({ length: missingZeros }, () => "0"),
    ...rightParts,
  ];

  if (fullParts.length !== 8) return null;
  const hextets = fullParts.map((part) => Number.parseInt(part, 16));
  if (hextets.some((val) => Number.isNaN(val) || val < 0 || val > 0xffff)) return null;
  return hextets;
}

export function isDisallowedIpv6(rawIp: string): boolean {
  const { ip, hasZone } = stripIpv6BracketsAndZone(rawIp);
  if (hasZone) return true;
  const hextets = expandIpv6Hextets(ip);
  if (!hextets) return true;

  const isAllZeroPrefix =
    hextets[0] === 0 &&
    hextets[1] === 0 &&
    hextets[2] === 0 &&
    hextets[3] === 0 &&
    hextets[4] === 0;

  // :: (unspecified) and ::1 (loopback) and ::/96 IPv4-compatible
  if (isAllZeroPrefix && hextets[5] === 0) {
    if (hextets[6] === 0 && (hextets[7] === 0 || hextets[7] === 1)) {
      return true;
    }
    const embeddedV4 = `${hextets[6] >> 8}.${hextets[6] & 0xff}.${hextets[7] >> 8}.${hextets[7] & 0xff}`;
    return isDisallowedIpv4(embeddedV4);
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (isAllZeroPrefix && hextets[5] === 0xffff) {
    const embeddedV4 = `${hextets[6] >> 8}.${hextets[6] & 0xff}.${hextets[7] >> 8}.${hextets[7] & 0xff}`;
    return isDisallowedIpv4(embeddedV4);
  }

  // 64:ff9b::/96 (NAT64 well-known) & 64:ff9b:1::/48 (local-use NAT64)
  if (hextets[0] === 0x0064 && hextets[1] === 0xff9b) {
    if (hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0) {
      const embeddedV4 = `${hextets[6] >> 8}.${hextets[6] & 0xff}.${hextets[7] >> 8}.${hextets[7] & 0xff}`;
      return isDisallowedIpv4(embeddedV4);
    }
    if (hextets[2] === 1) return true;
  }

  // 100::/64 (Discard-Only)
  if (hextets[0] === 0x0100 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0) {
    return true;
  }

  // 2001:db8::/32 (Documentation) and 2001:10::/28 (ORCHID)
  if (hextets[0] === 0x2001 && (hextets[1] === 0x0db8 || (hextets[1] & 0xfff0) === 0x0010)) {
    return true;
  }

  // fc00::/7 (Unique Local Address fc00:: - fdff::)
  if ((hextets[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (Link-Local)
  if ((hextets[0] & 0xffc0) === 0xfe80) {
    return true;
  }

  // ff00::/8 (Multicast)
  if ((hextets[0] & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

export function isPublicIpAddress(rawIp: string): boolean {
  const { ip, hasZone } = stripIpv6BracketsAndZone(rawIp);
  if (hasZone) return false;
  const version = net.isIP(ip);
  if (version === 4) {
    return !isDisallowedIpv4(ip);
  }
  if (version === 6) {
    return !isDisallowedIpv6(ip);
  }
  return false;
}

export function isRestrictedSocialDomain(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
  return RESTRICTED_SOCIAL_DOMAINS.some(
    (restricted) => host === restricted || host.endsWith(`.${restricted}`),
  );
}

export function isDisallowedHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || host.length > 253) return true;
  if (DISALLOWED_EXACT_HOSTS.has(host)) return true;
  if (DISALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  return false;
}

async function defaultDnsResolver(hostname: string): Promise<DnsLookupAddress[]> {
  return lookup(hostname, { all: true, verbatim: true });
}

export function parseHttpOrHttpsUrl(rawInput: string): URL | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const candidate =
    trimmed.startsWith("http://") || trimmed.startsWith("https://")
      ? trimmed
      : trimmed.includes("://")
        ? trimmed
        : `https://${trimmed}`;

  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

export async function validatePublicFetchUrl(
  rawUrl: string,
  options?: {
    dnsResolver?: DnsResolver;
  },
): Promise<UrlValidationResult> {
  const parsed = parseHttpOrHttpsUrl(rawUrl);
  if (!parsed) {
    return { ok: false, reason: "Invalid website URL." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: "Only http and https URLs are permitted." };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URLs with embedded credentials are not permitted." };
  }

  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    return { ok: false, reason: "Only standard HTTP/HTTPS ports are permitted." };
  }

  const rawHost = parsed.hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!rawHost) {
    return { ok: false, reason: "URL hostname is empty." };
  }

  if (isDisallowedHostname(rawHost)) {
    return { ok: false, reason: "Internal or local hostnames cannot be fetched." };
  }

  if (isRestrictedSocialDomain(rawHost)) {
    return {
      ok: false,
      reason: "Restricted social platform URLs are excluded from automated fetching.",
    };
  }

  const { ip: strippedHost } = stripIpv6BracketsAndZone(rawHost);
  const ipVersion = net.isIP(strippedHost);
  if (ipVersion !== 0) {
    if (!isPublicIpAddress(strippedHost)) {
      return { ok: false, reason: "Private, loopback, or reserved IP addresses cannot be fetched." };
    }
    return {
      ok: true,
      url: parsed,
      hostname: rawHost,
      resolvedAddresses: [strippedHost],
    };
  }

  if (!rawHost.includes(".")) {
    return { ok: false, reason: "Single-label internal hostnames cannot be fetched." };
  }

  const resolver = options?.dnsResolver ?? defaultDnsResolver;
  let records: DnsLookupAddress[];
  try {
    records = await resolver(rawHost);
  } catch {
    return { ok: false, reason: "Hostname DNS resolution failed." };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, reason: "Hostname did not resolve to any IP addresses." };
  }

  const resolvedAddresses: string[] = [];
  for (const record of records) {
    if (!isPublicIpAddress(record.address)) {
      return {
        ok: false,
        reason: "Resolved IP belongs to a private, loopback, link-local, or reserved range.",
      };
    }
    resolvedAddresses.push(record.address);
  }

  return {
    ok: true,
    url: parsed,
    hostname: rawHost,
    resolvedAddresses,
  };
}
