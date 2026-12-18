import { normalizeBusinessName, normalizeDomain } from "../dedup";
import { parseHttpOrHttpsUrl } from "../ssrf-guard";
import type { DiscoveryCandidate } from "../types";

const MAX_CSV_BYTES = 512 * 1024;
const MAX_CSV_ROWS = 200;

export interface CsvParseResult {
  candidates: DiscoveryCandidate[];
  rowsParsed: number;
  rowsSkipped: number;
  warnings: string[];
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, ""); // Strip UTF-8 BOM if present

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell.trim());
      currentCell = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i++;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeaderName(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function pickColumn(
  rowObj: Record<string, string>,
  aliases: readonly string[],
): string | null {
  for (const alias of aliases) {
    const value = rowObj[alias];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

export function parseProspectCsv(
  rawCsv: string,
  defaults?: {
    country?: string | null;
    industry?: string | null;
    location?: string | null;
  },
): CsvParseResult {
  if (typeof rawCsv !== "string" || rawCsv.trim().length === 0) {
    throw new Error("CSV input is empty.");
  }

  if (Buffer.byteLength(rawCsv, "utf8") > MAX_CSV_BYTES) {
    throw new Error("CSV payload exceeds the 512 KB limit.");
  }

  const matrix = parseCsvRows(rawCsv);
  if (matrix.length < 2) {
    throw new Error("CSV must include a header row and at least one prospect row.");
  }

  const headers = matrix[0].map(normalizeHeaderName);
  const dataRows = matrix.slice(1);
  if (dataRows.length > MAX_CSV_ROWS) {
    throw new Error(`CSV exceeds the ${MAX_CSV_ROWS}-row limit per import.`);
  }

  const seenKeys = new Set<string>();
  const candidates: DiscoveryCandidate[] = [];
  const warnings: string[] = [];
  let rowsSkipped = 0;

  for (let idx = 0; idx < dataRows.length; idx++) {
    const row = dataRows[idx];
    const rowObj: Record<string, string> = {};
    for (let col = 0; col < headers.length; col++) {
      const header = headers[col];
      if (header) {
        rowObj[header] = row[col] ?? "";
      }
    }

    const rawName = pickColumn(rowObj, [
      "business_name",
      "company_name",
      "company",
      "brand_name",
      "brand",
      "name",
      "organization",
    ]);
    const rawWebsite = pickColumn(rowObj, [
      "website",
      "website_url",
      "url",
      "domain",
      "site",
      "homepage",
    ]);
    const parsedWebsite = rawWebsite ? parseHttpOrHttpsUrl(rawWebsite) : null;
    const normalizedWebsite = parsedWebsite ? parsedWebsite.toString() : null;
    const domain = normalizedWebsite ? normalizeDomain(normalizedWebsite) : null;

    if (!rawName && !domain) {
      rowsSkipped++;
      warnings.push(`Row ${idx + 2}: missing both business name and valid website URL.`);
      continue;
    }

    const derivedName =
      rawName ??
      (domain
        ? domain.split(".")[0].charAt(0).toUpperCase() + domain.split(".")[0].slice(1)
        : "Unknown Business");

    const country =
      pickColumn(rowObj, ["country", "nation"]) ?? defaults?.country ?? null;
    const industry =
      pickColumn(rowObj, ["industry", "category", "sector", "vertical"]) ??
      defaults?.industry ??
      null;
    const city =
      pickColumn(rowObj, ["location", "city", "state", "region"]) ??
      defaults?.location ??
      null;
    const description = pickColumn(rowObj, ["description", "about", "summary", "notes"]);
    const contactEmail = pickColumn(rowObj, [
      "public_email",
      "email",
      "contact_email",
      "support_email",
    ]);
    const contactPhone = pickColumn(rowObj, [
      "public_phone",
      "phone",
      "contact_phone",
      "whatsapp",
      "mobile",
    ]);
    const sourceUrl =
      pickColumn(rowObj, ["source_url", "source"]) ?? normalizedWebsite ?? null;

    const dedupeKey = domain
      ? `domain:${domain}`
      : `name:${normalizeBusinessName(derivedName)}|${(country ?? "").toLowerCase()}`;

    if (seenKeys.has(dedupeKey)) {
      rowsSkipped++;
      warnings.push(`Row ${idx + 2}: duplicate entry within CSV upload (${derivedName}).`);
      continue;
    }
    seenKeys.add(dedupeKey);

    candidates.push({
      dedupeKey,
      sourceType: "csv",
      companyName: derivedName,
      website: normalizedWebsite,
      domain,
      industry,
      country,
      city,
      description,
      contactEmail,
      contactPhone,
      sourceUrl,
      rawSnippet: description,
      rawRow: rowObj,
    });
  }

  return {
    candidates,
    rowsParsed: dataRows.length,
    rowsSkipped,
    warnings,
  };
}
