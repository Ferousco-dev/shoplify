import { shopifyGql } from "@/lib/shopify";

/**
 * Theme metafield bindings: audit, and repoint the old namespace.
 *
 * THE PROBLEM. The product data is written to `custom.alivio_*`, which is what
 * the spec requires. The live theme reads `alivio.*`, the old namespace. Both
 * exist, the data is correct, and the page renders nothing, because the theme
 * is looking in the wrong place. Every metafield section is affected.
 *
 * WHY THIS IS NOT AUTOMATIC. Editing a published theme is editing a live
 * storefront. So the default is to audit and report, and any write goes to an
 * UNPUBLISHED theme unless someone explicitly asks for the live one. A person
 * previews the copy and publishes it. Nothing here takes the shop down.
 *
 * ACCESS. All of this needs read_themes, and writing needs write_themes. A
 * Shopify custom-app token carries the scopes it had WHEN IT WAS ISSUED, so
 * ticking the boxes is not enough: the token has to be reissued afterwards.
 * That is the step people miss, and hasAccess() below is what tells you whether
 * it actually took effect.
 */

type Creds = { shopDomain: string; accessToken: string };

export type ThemeInfo = { id: string; name: string; role: string };

/** Every Liquid reference to a metafield, with where it was found. */
export type Binding = {
  file: string;
  line: number;
  /** The whole matched expression, e.g. product.metafields.alivio.benefit1_body */
  match: string;
  namespace: string;
  key: string;
  /** True when this is the old namespace and needs repointing. */
  stale: boolean;
  /** What it should say instead. */
  replacement: string | null;
};

/**
 * Is theme access actually granted on this token?
 *
 * Returns a plain answer rather than throwing, because "not yet" is the normal
 * state while we wait for the client and the caller wants to act on it.
 */
export async function hasThemeAccess(creds: Creds): Promise<{ ok: boolean; reason?: string }> {
  try {
    await shopifyGql<{ themes: { nodes: ThemeInfo[] } }>(
      creds,
      `query { themes(first: 1) { nodes { id } } }`,
    );
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message;
    if (/read_themes|Access denied/i.test(msg)) {
      return {
        ok: false,
        reason:
          "read_themes is not on this token. Tick read_themes and write_themes in the app's " +
          "Admin API scopes, then REISSUE the Admin API access token: an existing token keeps " +
          "the scopes it was created with.",
      };
    }
    return { ok: false, reason: msg.slice(0, 200) };
  }
}

export async function listThemes(creds: Creds): Promise<ThemeInfo[]> {
  const d = await shopifyGql<{ themes: { nodes: ThemeInfo[] } }>(
    creds,
    `query { themes(first: 20) { nodes { id name role } } }`,
  );
  return d.themes.nodes;
}

/** Every Liquid/JSON file in a theme, with its contents. */
async function themeFiles(creds: Creds, themeId: string): Promise<Array<{ filename: string; body: string }>> {
  const Q = `query($id: ID!, $after: String) {
    theme(id: $id) {
      files(first: 100, after: $after) {
        nodes { filename body { ... on OnlineStoreThemeFileBodyText { content } } }
        pageInfo { hasNextPage endCursor }
      }
    }
  }`;
  const out: Array<{ filename: string; body: string }> = [];
  let after: string | null = null;
  for (let page = 0; page < 30; page++) {
    const d: {
      theme: {
        files: {
          nodes: Array<{ filename: string; body?: { content?: string } | null }>;
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      };
    } = await shopifyGql(creds, Q, { id: themeId, after });
    for (const n of d.theme.files.nodes) {
      const content = n.body?.content;
      if (typeof content === "string") out.push({ filename: n.filename, body: content });
    }
    if (!d.theme.files.pageInfo.hasNextPage) break;
    after = d.theme.files.pageInfo.endCursor;
  }
  return out;
}

// product.metafields.<namespace>.<key>  in Liquid, with or without brackets.
const DOT = /\b((?:product|item|block\.settings\.\w+)\.metafields)\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)/g;
// product.metafields["namespace"]["key"]
const BRACKET =
  /\b((?:product|item)\.metafields)\[\s*["']([A-Za-z0-9_]+)["']\s*\]\[\s*["']([A-Za-z0-9_]+)["']\s*\]/g;

/**
 * The rename. `alivio.benefit1_body` becomes `custom.alivio_benefit1_body`.
 * Anything already on `custom` is left alone.
 */
function repoint(namespace: string, key: string): string | null {
  if (namespace !== "alivio") return null;
  return `custom.alivio_${key}`;
}

/** Find every metafield binding in a theme and mark the stale ones. */
export async function auditThemeBindings(creds: Creds, themeId: string): Promise<Binding[]> {
  const files = await themeFiles(creds, themeId);
  const found: Binding[] = [];

  for (const f of files) {
    if (!/\.(liquid|json)$/.test(f.filename)) continue;
    const lines = f.body.split("\n");
    lines.forEach((line, i) => {
      for (const re of [DOT, BRACKET]) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line))) {
          const [whole, , namespace, key] = m;
          const replacement = repoint(namespace, key);
          found.push({
            file: f.filename,
            line: i + 1,
            match: whole,
            namespace,
            key,
            stale: replacement !== null,
            replacement: replacement ? whole.replace(`${namespace}.${key}`, replacement) : null,
          });
        }
      }
    });
  }
  return found;
}

/**
 * Rewrite the stale bindings in a theme.
 *
 * Returns the files it would change, and only writes when `apply` is true. The
 * caller decides which theme; nothing here selects the live one for you.
 */
export async function repointThemeBindings(
  creds: Creds,
  themeId: string,
  opts: { apply: boolean },
): Promise<{ files: Array<{ filename: string; changes: number }>; written: number; errors: string[] }> {
  const files = await themeFiles(creds, themeId);
  const out: Array<{ filename: string; changes: number }> = [];
  const errors: string[] = [];
  let written = 0;

  const UPSERT = `mutation($themeId: ID!, $files: [OnlineStoreThemeFilesUpsertFileInput!]!) {
    themeFilesUpsert(themeId: $themeId, files: $files) {
      upsertedThemeFiles { filename }
      userErrors { filename message }
    }
  }`;

  for (const f of files) {
    if (!/\.(liquid|json)$/.test(f.filename)) continue;
    let body = f.body;
    let changes = 0;

    body = body.replace(DOT, (whole, prefix, ns, key) => {
      const r = repoint(ns, key);
      if (!r) return whole;
      changes++;
      return `${prefix}.${r}`;
    });
    body = body.replace(BRACKET, (whole, prefix, ns, key) => {
      const r = repoint(ns, key);
      if (!r) return whole;
      changes++;
      const [newNs, newKey] = r.split(".");
      return `${prefix}["${newNs}"]["${newKey}"]`;
    });

    if (!changes) continue;
    out.push({ filename: f.filename, changes });
    if (!opts.apply) continue;

    try {
      const res = await shopifyGql<{
        themeFilesUpsert: { userErrors: Array<{ filename?: string; message: string }> };
      }>(creds, UPSERT, {
        themeId,
        files: [{ filename: f.filename, body: { type: "TEXT", value: body } }],
      });
      const errs = res.themeFilesUpsert.userErrors ?? [];
      if (errs.length) errors.push(`${f.filename}: ${errs.map((e) => e.message).join("; ")}`);
      else written++;
    } catch (e) {
      errors.push(`${f.filename}: ${(e as Error).message.slice(0, 160)}`);
    }
  }

  return { files: out, written, errors };
}

/** Does this theme contain the product template the spec requires? */
export async function hasTemplate(creds: Creds, themeId: string, suffix: string): Promise<boolean> {
  const files = await themeFiles(creds, themeId);
  return files.some((f) => new RegExp(`^templates/product\\.${suffix}\\.(liquid|json)$`).test(f.filename));
}
