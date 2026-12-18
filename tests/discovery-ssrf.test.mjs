import test from "node:test";
import assert from "node:assert/strict";

const {
  isDisallowedIpv4,
  isDisallowedIpv6,
  isRestrictedSocialDomain,
  validatePublicFetchUrl,
} = await import("@/lib/discovery/ssrf-guard");

const {
  extractWebsiteMetadata,
  fetchPublicWebsite,
} = await import("@/lib/discovery/public-fetcher");

test("SSRF guard rejects private, loopback, CGNAT, link-local, and metadata IPs", async () => {
  for (const ip of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.10",
    "100.64.0.1",
    "169.254.169.254",
    "0.0.0.1",
    "224.0.0.1",
  ]) {
    assert.equal(isDisallowedIpv4(ip), true, `Expected IPv4 ${ip} to be blocked`);
  }
  assert.equal(isDisallowedIpv4("93.184.216.34"), false);

  for (const ip6 of [
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
  ]) {
    assert.equal(isDisallowedIpv6(ip6), true, `Expected IPv6 ${ip6} to be blocked`);
  }
  assert.equal(isDisallowedIpv6("2606:2800:220:1:248:1893:25c8:1946"), false);

  for (const unsafeUrl of [
    "file:///etc/passwd",
    "ftp://files.example.com/list",
    "http://user:pass@publicbrand.in",
    "https://publicbrand.in:22/admin",
    "http://localhost:3000/api/health",
    "http://internal-service.local/secret",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "https://www.linkedin.com/company/acme",
    "https://instagram.com/somebrand",
  ]) {
    const res = await validatePublicFetchUrl(unsafeUrl, {
      dnsResolver: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(res.ok, false, `Expected ${unsafeUrl} to fail validation`);
  }
});

test("SSRF guard rejects DNS rebinding to private IPs and restricts social domains", async () => {
  assert.equal(isRestrictedSocialDomain("linkedin.com"), true);
  assert.equal(isRestrictedSocialDomain("in.linkedin.com"), true);
  assert.equal(isRestrictedSocialDomain("www.instagram.com"), true);
  assert.equal(isRestrictedSocialDomain("acmed2c.in"), false);

  const rebindRes = await validatePublicFetchUrl("https://evil-rebind.example", {
    dnsResolver: async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.4", family: 4 },
    ],
  });
  assert.equal(rebindRes.ok, false);
  assert.match(rebindRes.reason, /private|loopback|reserved/i);

  const validRes = await validatePublicFetchUrl("https://acmed2c.in/about", {
    dnsResolver: async () => [{ address: "93.184.216.34", family: 4 }],
  });
  assert.equal(validRes.ok, true);
});

test("fetchPublicWebsite blocks unsafe redirects before connecting to target hop", async () => {
  const fetchedUrls = [];

  const result = await fetchPublicWebsite("https://redirecting-brand.in", {
    dnsResolver: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (input) => {
      fetchedUrls.push(String(input));
      return new Response("", {
        status: 302,
        headers: {
          Location: "http://169.254.169.254/latest/meta-data/",
        },
      });
    },
  });

  assert.equal(fetchedUrls.length, 1);
  assert.ok(result.fetchError);
  assert.match(result.fetchError, /private|loopback|reserved/i);
});

test("extractWebsiteMetadata extracts verified metadata, WhatsApp signals, contacts, and social links", () => {
  const sampleHtml = `
    <!doctype html>
    <html>
      <head>
        <title>Kaya Botanics India | Clean Ayurveda Skincare</title>
        <meta name="description" content="Direct-to-consumer Ayurvedic skincare crafted in Bengaluru." />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Organization",
            "name": "Kaya Botanics India Pvt Ltd",
            "email": "care@kayabotanics.in",
            "telephone": "+91 98765 43210",
            "address": {
              "@type": "PostalAddress",
              "addressLocality": "Bengaluru",
              "addressCountry": "India"
            }
          }
        </script>
      </head>
      <body>
        <a href="https://wa.me/919876543210">Chat with us on WhatsApp</a>
        <script src="https://cdn.interakt.ai/widget.js"></script>
        <a href="mailto:hello@kayabotanics.in">Email</a>
        <a href="https://instagram.com/kayabotanics">Instagram</a>
      </body>
    </html>
  `;

  const info = extractWebsiteMetadata(
    sampleHtml,
    "https://kayabotanics.in/",
    200,
    "2026-12-18T00:00:00.000Z",
  );

  assert.equal(info.companyNameHint, "Kaya Botanics India Pvt Ltd");
  assert.equal(info.locationHint, "Bengaluru, India");
  assert.equal(info.whatsappDetected, true);
  assert.ok(info.whatsappSignals.some((s) => s.includes("wa.me")));
  assert.ok(info.whatsappSignals.some((s) => s.includes("interakt")));
  assert.ok(info.emails.includes("care@kayabotanics.in"));
  assert.ok(info.phones.some((p) => p.includes("98765")));
  assert.equal(info.socialLinks[0]?.platform, "instagram");
});
