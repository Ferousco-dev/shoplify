import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { driveAuthUrl, getDriveOAuth } from "@/lib/hub/drive";

export const runtime = "nodejs";

/** Kick off the Google Drive OAuth consent flow. */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) {
    return NextResponse.redirect(new URL("/dashboard/integrations?drive=auth_required", req.url));
  }
  const oauth = await getDriveOAuth(auth.storeId);
  if (!oauth) {
    return NextResponse.redirect(new URL("/dashboard/integrations?drive=not_configured", req.url));
  }
  const redirectUri = `${new URL(req.url).origin}/api/hub/drive/callback`;
  return NextResponse.redirect(driveAuthUrl(oauth.clientId, redirectUri, auth.storeId));
}
