import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireStore } from "@/lib/session";
import { LIBRARY_TAGS, type LibraryTag } from "@/lib/hub/constants";
import type { HubBlock } from "@/lib/hub/blocks";

export const runtime = "nodejs";

function isTag(v: string): v is LibraryTag {
  return (LIBRARY_TAGS as readonly string[]).includes(v);
}

/** List library blocks, optionally filtered by ?tag=scene|character|template. */
export async function GET(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const tag = new URL(req.url).searchParams.get("tag");
  let query = supabaseAdmin
    .from("hub_blocks")
    .select("id, tag, name, prompt, meta")
    .eq("store_id", auth.storeId)
    .order("created_at", { ascending: false });
  if (tag && isTag(tag)) query = query.eq("tag", tag);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ blocks: (data ?? []) as HubBlock[] });
}

/** Add to Collection — paste + name + tag + save. */
export async function POST(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    tag?: string;
    name?: string;
    prompt?: string;
    meta?: Record<string, unknown>;
  };

  const name = body.name?.trim();
  const prompt = body.prompt?.trim();
  if (!body.tag || !isTag(body.tag)) {
    return NextResponse.json({ error: "tag must be scene, character, or template" }, { status: 400 });
  }
  if (!name || !prompt) {
    return NextResponse.json({ error: "name and prompt are required" }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from("hub_blocks")
    .insert({
      store_id: auth.storeId,
      tag: body.tag,
      name,
      prompt,
      meta: body.meta ?? {},
    })
    .select("id, tag, name, prompt, meta")
    .single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ block: data as HubBlock });
}

/** Edit an existing block — { id, name?, prompt?, meta? }. */
export async function PUT(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const body = (await req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    prompt?: string;
    meta?: Record<string, unknown>;
  };
  if (!body.id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (typeof body.name === "string") {
    if (!body.name.trim()) return NextResponse.json({ error: "name cannot be empty" }, { status: 400 });
    patch.name = body.name.trim();
  }
  if (typeof body.prompt === "string") {
    if (!body.prompt.trim()) return NextResponse.json({ error: "prompt cannot be empty" }, { status: 400 });
    patch.prompt = body.prompt.trim();
  }
  if (body.meta && typeof body.meta === "object") patch.meta = body.meta;

  const { data, error } = await supabaseAdmin
    .from("hub_blocks")
    .update(patch)
    .eq("id", body.id)
    .eq("store_id", auth.storeId)
    .select("id, tag, name, prompt, meta")
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Block not found" }, { status: 404 });
  return NextResponse.json({ block: data as HubBlock });
}

/** Delete a library block by ?id=. */
export async function DELETE(req: Request) {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  const { error } = await supabaseAdmin
    .from("hub_blocks")
    .delete()
    .eq("id", id)
    .eq("store_id", auth.storeId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
