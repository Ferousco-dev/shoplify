import fs from "node:fs/promises";
import path from "node:path";
import { uploadToR2 } from "@/lib/storage/r2";

/**
 * The fixed founder reference photo.
 *
 * Person shots (Founders / UGC) must always show the SAME founder rather than a
 * newly-invented person, so we keep a sample photo at `sample/founder.png` and
 * feed it to the engine as the lead reference image. Uploads to Cloudflare R2
 * so the engine can reach it with zero egress costs.
 */

const SAMPLE_PATH = process.env.HUB_FOUNDER_SAMPLE || "sample/founder.png";
const REMOTE_PATH = "hub/_assets/founder.png";

let cachedUrl: string | null = null;

export async function getFounderReferenceUrl(): Promise<string | null> {
  if (cachedUrl) return cachedUrl;

  let bytes: Buffer;
  try {
    bytes = await fs.readFile(path.join(process.cwd(), SAMPLE_PATH));
  } catch {
    return null; // no sample configured — caller falls back to product refs only
  }

  try {
    const result = await uploadToR2(REMOTE_PATH, bytes, "image/png");
    cachedUrl = result.publicUrl;
    return cachedUrl;
  } catch (err) {
    console.error("[hub] founder sample upload to R2 failed:", (err as Error).message);
    return null;
  }
}
