import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { saveFcmToken } from "@/lib/hub/fcm";

export const runtime = "nodejs";

/** Register this browser's FCM device token for the store's push notifications. */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as { token?: string };
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token || token.length < 20) {
    return NextResponse.json({ error: "token required" }, { status: 400 });
  }
  await saveFcmToken(auth.storeId, token);
  return NextResponse.json({ ok: true });
}
