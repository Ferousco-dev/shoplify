import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { exchangeCode, saveDriveConnection, getDriveConnection, getDriveOAuth } from "@/lib/hub/drive";

export const runtime = "nodejs";

/** Google OAuth redirect target — exchange the code and store the connection. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const settings = new URL("/dashboard/integrations", url.origin);

  const auth = await requireStore();
  if ("error" in auth) {
    settings.searchParams.set("drive", "auth_required");
    return NextResponse.redirect(settings);
  }

  const err = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  if (err || !code) {
    settings.searchParams.set("drive", "error");
    return NextResponse.redirect(settings);
  }

  try {
    const oauth = await getDriveOAuth(auth.storeId);
    if (!oauth) {
      settings.searchParams.set("drive", "not_configured");
      return NextResponse.redirect(settings);
    }
    const redirectUri = `${url.origin}/api/hub/drive/callback`;
    const { refreshToken, email } = await exchangeCode(oauth, code, redirectUri);

    // Google only returns a refresh_token on first consent. If the user
    // reconnected without one, keep the existing token but refresh the email.
    let token = refreshToken;
    if (!token) {
      const existing = await getDriveConnection(auth.storeId);
      token = existing?.refreshToken ?? null;
    }
    if (!token) {
      settings.searchParams.set("drive", "no_refresh");
      return NextResponse.redirect(settings);
    }

    await saveDriveConnection(auth.storeId, { refreshToken: token, email });
    settings.searchParams.set("drive", "connected");
    return NextResponse.redirect(settings);
  } catch {
    settings.searchParams.set("drive", "error");
    return NextResponse.redirect(settings);
  }
}
