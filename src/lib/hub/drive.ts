import { supabaseAdmin } from "@/lib/supabase-admin";

/**
 * Google Drive integration via OAuth (drive.file scope — the app only ever
 * sees files it creates).
 *
 * The OAuth client (Client ID + Secret) can be set two ways:
 *   1. In the app — Integrations → Google Drive (stored per store), OR
 *   2. Server env — GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET.
 * Per-store settings win; env is the fallback. Uses the Drive REST API
 * directly (fetch) — no SDK dependency.
 */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
];

export type OAuthCreds = { clientId: string; clientSecret: string };

// ─── Per-store config (store_integrations: google_drive) ────

type DriveConfigRow = {
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  email?: string;
};

async function readDriveConfig(storeId: string): Promise<DriveConfigRow> {
  const { data } = await supabaseAdmin
    .from("store_integrations")
    .select("config")
    .eq("store_id", storeId)
    .eq("integration_type", "google_drive")
    .maybeSingle();
  return (data?.config ?? {}) as DriveConfigRow;
}

async function mergeDriveConfig(storeId: string, patch: Partial<DriveConfigRow>): Promise<void> {
  const current = await readDriveConfig(storeId);
  await supabaseAdmin.from("store_integrations").upsert(
    {
      store_id: storeId,
      integration_type: "google_drive",
      config: { ...current, ...patch },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "store_id,integration_type" },
  );
}

/** OAuth client creds for a store — DB first, env fallback. */
export async function getDriveOAuth(storeId: string): Promise<OAuthCreds | null> {
  const cfg = await readDriveConfig(storeId);
  const clientId = cfg.client_id || process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = cfg.client_secret || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export async function driveConfigured(storeId: string): Promise<boolean> {
  return !!(await getDriveOAuth(storeId));
}

/** Whether the OAuth client came from per-store settings (vs env). */
export async function driveOAuthSource(storeId: string): Promise<"store" | "env" | "none"> {
  const cfg = await readDriveConfig(storeId);
  if (cfg.client_id && cfg.client_secret) return "store";
  if (process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET) return "env";
  return "none";
}

export async function saveDriveOAuth(storeId: string, creds: OAuthCreds): Promise<void> {
  await mergeDriveConfig(storeId, { client_id: creds.clientId, client_secret: creds.clientSecret });
}

// ─── OAuth flow ─────────────────────────────────────────────

export function driveAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: SCOPES.join(" "),
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCode(
  oauth: OAuthCreds,
  code: string,
  redirectUri: string,
): Promise<{ refreshToken: string | null; accessToken: string; email: string | null }> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const tok = (await res.json()) as { refresh_token?: string; access_token: string };

  let email: string | null = null;
  try {
    const who = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${tok.access_token}` } });
    if (who.ok) email = ((await who.json()) as { email?: string }).email ?? null;
  } catch {
    /* email is cosmetic */
  }
  return { refreshToken: tok.refresh_token ?? null, accessToken: tok.access_token, email };
}

async function accessFromRefresh(oauth: OAuthCreds, refreshToken: string): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: oauth.clientId,
      client_secret: oauth.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`Google refresh ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return ((await res.json()) as { access_token: string }).access_token;
}

// ─── Connection ─────────────────────────────────────────────

export type DriveConnection = { refreshToken: string; email: string | null; oauth: OAuthCreds };

export async function getDriveConnection(storeId: string): Promise<DriveConnection | null> {
  const cfg = await readDriveConfig(storeId);
  const oauth = await getDriveOAuth(storeId);
  if (!cfg.refresh_token || !oauth) return null;
  return { refreshToken: cfg.refresh_token, email: cfg.email ?? null, oauth };
}

export async function saveDriveConnection(
  storeId: string,
  conn: { refreshToken: string; email: string | null },
): Promise<void> {
  await mergeDriveConfig(storeId, { refresh_token: conn.refreshToken, email: conn.email ?? undefined });
}

/** Disconnect Drive but keep the OAuth client creds so re-connect is one click. */
export async function deleteDriveConnection(storeId: string): Promise<void> {
  const cfg = await readDriveConfig(storeId);
  await supabaseAdmin.from("store_integrations").upsert(
    {
      store_id: storeId,
      integration_type: "google_drive",
      config: { client_id: cfg.client_id, client_secret: cfg.client_secret },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "store_id,integration_type" },
  );
}

// ─── Drive file ops ─────────────────────────────────────────

async function ensureFolder(access: string, name: string, parentId: string): Promise<string> {
  const safe = name.replace(/'/g, "\\'");
  const q = `name='${safe}' and mimeType='${FOLDER_MIME}' and '${parentId}' in parents and trashed=false`;
  const listRes = await fetch(`${FILES_URL}?q=${encodeURIComponent(q)}&fields=files(id)&spaces=drive`, {
    headers: { Authorization: `Bearer ${access}` },
  });
  if (listRes.ok) {
    const found = ((await listRes.json()) as { files?: Array<{ id: string }> }).files;
    if (found?.length) return found[0].id;
  }
  const createRes = await fetch(`${FILES_URL}?fields=id`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
  });
  if (!createRes.ok) throw new Error(`Drive folder create ${createRes.status}: ${(await createRes.text()).slice(0, 200)}`);
  return ((await createRes.json()) as { id: string }).id;
}

async function ensureFolderPath(access: string, segments: string[]): Promise<string> {
  let parent = "root";
  for (const seg of segments) parent = await ensureFolder(access, seg, parent);
  return parent;
}

const BOUNDARY = "alivio_drive_boundary_a91f7c3d5e";

/** Upload a file into a Drive folder path, make it link-readable, return a URL. */
export async function uploadToDrive(opts: {
  oauth: OAuthCreds;
  refreshToken: string;
  segments: string[];
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
}): Promise<{ fileId: string; url: string }> {
  const access = await accessFromRefresh(opts.oauth, opts.refreshToken);
  const folderId = await ensureFolderPath(access, opts.segments);

  const metadata = { name: opts.filename, parents: [folderId] };
  const pre = `--${BOUNDARY}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${BOUNDARY}\r\nContent-Type: ${opts.mimeType}\r\n\r\n`;
  const post = `\r\n--${BOUNDARY}--`;
  const body = new Blob([pre, opts.bytes, post], { type: `multipart/related; boundary=${BOUNDARY}` });

  const upRes = await fetch(`${UPLOAD_URL}?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}` },
    body,
  });
  if (!upRes.ok) throw new Error(`Drive upload ${upRes.status}: ${(await upRes.text()).slice(0, 200)}`);
  const fileId = ((await upRes.json()) as { id: string }).id;

  await fetch(`${FILES_URL}/${fileId}/permissions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: JSON.stringify({ role: "reader", type: "anyone" }),
  }).catch(() => {});

  return { fileId, url: drivePublicUrl(fileId, opts.mimeType) };
}

/**
 * A Drive URL the BROWSER can actually display.
 *
 * `drive.google.com/uc?export=view` 303s to drive.usercontent.google.com, which
 * answers with `cross-origin-resource-policy: same-site`. curl and Airtable
 * (both server-side) fetch it happily, so the file looks fine everywhere except
 * the one place it matters: an <img> on our own domain, where the browser
 * enforces CORP and renders a broken image.
 *
 * `lh3.googleusercontent.com/d/<id>` serves the same file with
 * `access-control-allow-origin: *` and no CORP restriction. The `=s2048` suffix
 * asks for the full-size render — without it Drive returns a 1600px variant,
 * which would quietly downgrade the 2K output.
 *
 * lh3 only serves images; video keeps the original download URL.
 */
export function drivePublicUrl(fileId: string, mimeType: string): string {
  return mimeType.startsWith("image/")
    ? `https://lh3.googleusercontent.com/d/${fileId}=s2048`
    : `https://drive.google.com/uc?export=view&id=${fileId}`;
}
