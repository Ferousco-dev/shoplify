import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { deleteDriveConnection } from "@/lib/hub/drive";

export const runtime = "nodejs";

/** Disconnect Google Drive — storage falls back to Supabase. */
export async function POST() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  await deleteDriveConnection(auth.storeId);
  return NextResponse.json({ ok: true });
}
