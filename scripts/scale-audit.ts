/**
 * Scale audit: for already-generated PERSON / HANDS shots, ask a vision model to
 * estimate the product's real-world size from human proportions, then compare it
 * with the product's stated dimensions. Read-only (database + vision calls).
 *
 *   npx tsx --tsconfig tsconfig.json scripts/scale-audit.ts [limit]
 *
 * Verdict bands on the ratio estimated / stated longest side:
 *   < 0.65  too small     0.65-1.5  ok     > 1.5  too big
 */
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" }); loadEnv({ path: ".env" });

const LIMIT = Number(process.argv[2]) || 24;
const MODULES = ["human_founder", "human_founder_blue", "human_hands", "life_ugc1", "life_ugc2", "life_ugc3"];

async function main() {
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const { supabaseAdmin } = await import("@/lib/supabase-admin");
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY!, timeout: 60_000, maxRetries: 1 });
  const model = process.env.CLAUDE_VISION_MODEL || "claude-sonnet-4-5";

  const { data: jobs } = await supabaseAdmin
    .from("hub_generation_jobs")
    .select("id, product_id, module, version, image_url, created_at")
    .in("module", MODULES)
    .eq("status", "done")
    .not("image_url", "is", null)
    .order("created_at", { ascending: false })
    .limit(400);

  // newest job per product+module, then spread across products
  const seen = new Set<string>();
  const picks: NonNullable<typeof jobs> = [];
  for (const j of jobs ?? []) {
    const k = `${j.product_id}:${j.module}`;
    if (seen.has(k)) continue;
    seen.add(k);
    picks.push(j);
  }

  const ids = [...new Set(picks.map((j) => j.product_id as string))];
  const { data: prods } = await supabaseAdmin.from("products").select("id, title, attributes").in("id", ids);
  const dims = new Map<string, { title: string; summary: string; longest: number }>();
  for (const p of prods ?? []) {
    const d = ((p.attributes as { supplier?: { dimensions?: Record<string, number | string> } } | null)?.supplier?.dimensions) ?? {};
    const nums = [d.length_cm, d.width_cm, d.height_cm].map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (nums.length) dims.set(p.id as string, { title: String(p.title ?? "").slice(0, 50), summary: String(d.summary ?? ""), longest: Math.max(...nums) });
  }

  const rows: Array<{ title: string; module: string; stated: number; est: number; ratio: number; verdict: string; note: string }> = [];
  for (const j of picks) {
    if (rows.length >= LIMIT) break;
    const d = dims.get(j.product_id as string);
    if (!d) continue;
    try {
      const r = await fetch(j.image_url as string, { signal: AbortSignal.timeout(30_000) });
      const mime = (r.headers.get("content-type")?.split(";")[0] || "image/jpeg") as "image/jpeg" | "image/png" | "image/webp";
      const b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
      const msg = await client.messages.create({
        model,
        max_tokens: 300,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: b64 } },
            { type: "text", text:
              `This is an e-commerce photo of a person (or hands) with a product. Using ONLY human proportions as the ruler ` +
              `(adult hand ~18 cm long, head ~23 cm tall, shoulder width ~40 cm), estimate the product's LONGEST real-world dimension as depicted, in cm. ` +
              `The product is "${d.title}". Do not use any stated size. Reply STRICT JSON: {"estimated_longest_cm": <number>, "note": "<8 words on what you measured against>"}` },
          ],
        }],
      });
      const text = msg.content.map((b) => ("text" in b ? b.text : "")).join("");
      const m = text.match(/\{[\s\S]*\}/);
      const o = m ? (JSON.parse(m[0]) as { estimated_longest_cm: number; note?: string }) : null;
      if (!o || !Number.isFinite(o.estimated_longest_cm)) continue;
      const ratio = o.estimated_longest_cm / d.longest;
      rows.push({ title: d.title, module: j.module as string, stated: d.longest, est: Math.round(o.estimated_longest_cm), ratio, verdict: ratio < 0.65 ? "TOO SMALL" : ratio > 1.5 ? "TOO BIG" : "ok", note: o.note ?? "" });
      const x = rows[rows.length - 1];
      console.log(`${x.verdict.padEnd(9)} ${x.module.padEnd(19)} stated ${String(x.stated).padStart(4)}cm est ${String(x.est).padStart(4)}cm x${x.ratio.toFixed(2)}  ${x.title}`);
    } catch (e) {
      console.log("skip", j.module, (e as Error).message.slice(0, 80));
    }
  }
  const bad = rows.filter((r) => r.verdict !== "ok");
  console.log(`\n${rows.length} audited, ${bad.length} off-scale (${bad.filter((r) => r.verdict === "TOO SMALL").length} small, ${bad.filter((r) => r.verdict === "TOO BIG").length} big)`);
}
main().catch((e) => { console.error(e); process.exit(1); });
