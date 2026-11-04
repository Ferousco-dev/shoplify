import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { saveDriveOAuth } from "@/lib/hub/drive";

export const runtime = "nodejs";

/** Save the store's Google OAuth client (Client ID + Secret) entered in-app. */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as { clientId?: string; clientSecret?: string };
  const clientId = body.clientId?.trim();
  const clientSecret = body.clientSecret?.trim();
  if (!clientId || !clientSecret) {
    return NextResponse.json({ error: "clientId and clientSecret are required" }, { status: 400 });
  }

  await saveDriveOAuth(auth.storeId, { clientId, clientSecret });
  return NextResponse.json({ ok: true });
}
