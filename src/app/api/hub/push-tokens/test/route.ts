import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { sendTestPush } from "@/lib/hub/fcm";

export const runtime = "nodejs";

/** Send a one-off test push to this store's registered devices and report the result. */
export async function POST() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const result = await sendTestPush(auth.storeId);
  return NextResponse.json(result);
}
