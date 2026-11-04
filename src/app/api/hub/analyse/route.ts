import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { analyseImageToBlock } from "@/lib/hub/analyse";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Analyse an image (by URL) into a suggested Scene or Character block. */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as { imageUrl?: string; tag?: string };
  if (!body.imageUrl) return NextResponse.json({ error: "imageUrl required" }, { status: 400 });
  const tag = body.tag === "character" ? "character" : "scene";

  try {
    const result = await analyseImageToBlock({ imageUrl: body.imageUrl, tag });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
