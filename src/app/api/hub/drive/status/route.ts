import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { driveConfigured, driveOAuthSource, getDriveConnection } from "@/lib/hub/drive";

export const runtime = "nodejs";

export type DriveStatus = {
  configured: boolean;
  source: "store" | "env" | "none";
  connected: boolean;
  email: string | null;
  redirectUri: string;
};

/** Connection state + where the OAuth client came from + the redirect URI. */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const [conn, configured, source] = await Promise.all([
    getDriveConnection(auth.storeId),
    driveConfigured(auth.storeId),
    driveOAuthSource(auth.storeId),
  ]);

  return NextResponse.json({
    configured,
    source,
    connected: !!conn,
    email: conn?.email ?? null,
    redirectUri: `${new URL(req.url).origin}/api/hub/drive/callback`,
  } satisfies DriveStatus);
}
