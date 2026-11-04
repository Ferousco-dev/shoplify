/**
 * CSV parsing for bulk import — PURE, no server dependencies.
 *
 * Kept separate from csv-import.ts (which pulls in Supabase and the scraper) so
 * the Add Product screen can preview a spreadsheet in the browser using the
 * exact same logic the server will apply on upload.
 */

export type ParsedImportRow = {
  title?: string;
  url1688?: string;
  urlAmazon?: string;
  urlSupplier?: string;
};

/* ────────────────────────── CSV parsing ────────────────────────── */

/**
 * Minimal RFC-4180 reader: handles quoted fields, embedded commas/newlines and
 * doubled quotes. Avoids adding a dependency for a one-file need.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  // Strip a UTF-8 BOM — Excel writes one and it corrupts the first header.
  const s = text.replace(/^﻿/, "");

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      // Swallow CRLF as one break.
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  row.push(field);
  rows.push(row);

  // Drop trailing blank lines.
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

function classifyUrl(url: string): keyof ParsedImportRow | null {
  const u = url.toLowerCase();
  if (!/^https?:\/\//.test(u)) return null;
  if (u.includes("1688.com")) return "url1688";
  if (u.includes("amazon.")) return "urlAmazon";
  return "urlSupplier";
}

/**
 * Map a CSV into import rows. Column names are matched loosely, so the client can
 * use whatever header wording she likes ("1688 link", "Amazon URL", "Product").
 * If a header row is absent or unrecognised, every URL-looking cell is classified
 * by its domain instead — so a bare one-column list of links still works.
 */
export function parseImportCsv(text: string): {
  rows: ParsedImportRow[];
  skipped: number;
} {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], skipped: 0 };

  const header = table[0].map((h) => h.trim().toLowerCase());
  const looksLikeHeader = header.some((h) =>
    /(1688|amazon|supplier|url|link|title|name|product|sku)/.test(h),
  ) && !header.some((h) => /^https?:\/\//.test(h));

  const idx = {
    title: -1,
    url1688: -1,
    urlAmazon: -1,
    urlSupplier: -1,
  };
  if (looksLikeHeader) {
    header.forEach((h, i) => {
      if (idx.url1688 < 0 && h.includes("1688")) idx.url1688 = i;
      else if (idx.urlAmazon < 0 && h.includes("amazon")) idx.urlAmazon = i;
      else if (idx.urlSupplier < 0 && /(supplier|other|url|link)/.test(h)) idx.urlSupplier = i;
      if (idx.title < 0 && /(title|name|product)/.test(h) && !/url|link/.test(h)) idx.title = i;
    });
  }

  const body = looksLikeHeader ? table.slice(1) : table;
  const rows: ParsedImportRow[] = [];
  let skipped = 0;

  for (const cells of body) {
    const out: ParsedImportRow = {};
    if (idx.title >= 0) out.title = (cells[idx.title] || "").trim() || undefined;

    // The DOMAIN decides the slot, never the column heading. A sheet with one
    // generic "Link" column is common, and a 1688 or Amazon URL sitting in it
    // must still reach its dedicated scraper rather than the general crawler.
    // Mapped columns are read first only so their order wins ties.
    const ordered = [
      cells[idx.url1688],
      cells[idx.urlAmazon],
      cells[idx.urlSupplier],
      ...cells,
    ];
    for (const cell of ordered) {
      const v = (cell || "").trim();
      if (!v) continue;
      const kind = classifyUrl(v);
      if (kind && !out[kind]) out[kind] = v;
    }
    // Title fallback: first non-URL, non-empty cell.
    if (!out.title) {
      const t = cells.find((c) => c.trim() && !/^https?:\/\//i.test(c.trim()));
      if (t) out.title = t.trim();
    }

    if (!out.url1688 && !out.urlAmazon && !out.urlSupplier) {
      skipped++;
      continue;
    }
    rows.push(out);
  }

  return { rows, skipped };
}
