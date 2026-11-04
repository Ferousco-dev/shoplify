import { NextResponse } from "next/server";
import { requireStore } from "@/lib/session";
import { conversationalEdit } from "@/lib/hub/edit-loop";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Conversational edit. DES-109 / REQ-101.
 *
 * The client types a message about a shot; the edit loop rewrites it into a
 * precise instruction, routes it (removals regenerate), verifies the result
 * against the ORIGINAL image and the instruction, retries once with the
 * judge's feedback, and falls back to regeneration - hard cap three image
 * calls. The result lands as version+1 through the normal QA machinery, and a
 * verified durable preference is remembered.
 *
 * Replaces the old one-shot editImage call, which never looked at the original
 * again after editing: it could not know whether the edit happened, whether
 * something ELSE changed, or whether the product survived - the three
 * questions that define a good edit (EditReward's criteria, GIE-Bench's
 * method; docs/research-edit-loop.md).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { id } = await ctx.params;

  const body = (await req.json().catch(() => ({}))) as { instruction?: string; message?: string };
  const message = (body.message ?? body.instruction ?? "").trim();
  if (!message) {
    return NextResponse.json({ error: "Say what you want changed" }, { status: 400 });
  }

  const result = await conversationalEdit({ storeId: auth.storeId, jobId: id, message });
  if (!result.ok) {
    return NextResponse.json({ error: result.error ?? "edit failed" }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    jobId: result.jobId,
    image_url: result.imageUrl,
    version: result.version,
    verdict: result.verdict,
    qaPass: result.qaPass,
    qaScore: result.qaScore,
    memory: result.memory,
    attempts: result.attempts,
    path: result.path,
  });
}
