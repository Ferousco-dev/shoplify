import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";

export const runtime = "nodejs";

/**
 * The exact Airtable-import webhook details for the current store, so the
 * Integrations page can show a copy-paste URL + secret instead of the client
 * hand-building the path (a wrong path returns an HTML 404 → JSON parse error).
 */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const origin =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || new URL(req.url).origin;
  const secret =
    process.env.AIRTABLE_WEBHOOK_SECRET ||
    process.env.RUNNER_SECRET ||
    process.env.SESSION_SECRET ||
    "";

  return NextResponse.json({
    url: `${origin}/api/hub/webhooks/airtable/${auth.storeId}`,
    header: "x-hub-secret",
    secret,
    secretConfigured: Boolean(secret),
  });
}
