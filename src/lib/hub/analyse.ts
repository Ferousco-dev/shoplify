import { getSession } from "@/lib/session";

/**
 * Image Analyser — Claude/Gemini vision turns an uploaded image or URL into a
 * reusable Scene or Character block the client can save to their library.
 */

const MODEL = process.env.GEMINI_VISION_MODEL || "gemini-2.5-flash";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

type AnalyseResult = { name: string; prompt: string };

export async function analyseImageToBlock(opts: {
  imageUrl: string;
  tag: "scene" | "character";
}): Promise<AnalyseResult> {
  const session = await getSession();
  const apiKey = session.geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY not configured");

  const imgRes = await fetch(opts.imageUrl);
  if (!imgRes.ok) throw new Error(`fetch image ${imgRes.status}`);
  const mimeType = imgRes.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  const b64 = Buffer.from(await imgRes.arrayBuffer()).toString("base64");

  const instruction =
    opts.tag === "scene"
      ? `Analyse this image as a reusable SCENE block for product photography. Describe the environment, lighting, mood, colour palette, and styling in a concise prompt (2–4 sentences) that could place ANY product into this scene. Do not mention any specific product in the image.`
      : `Analyse this image as a reusable CHARACTER block for UGC content. Describe the person's appearance, styling, and vibe in a concise prompt (2–4 sentences) suitable for consistent character generation. Do not mention any specific product.`;

  const url = `${BASE}/models/${MODEL}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: `${instruction}\n\nReturn strict JSON: {"name": "<short 2-4 word name>", "prompt": "<the block prompt>"}` },
            { inline_data: { mime_type: mimeType, data: b64 } },
          ],
        },
      ],
      generationConfig: { responseMimeType: "application/json", temperature: 0.4 },
    }),
  });
  if (!res.ok) throw new Error(`Gemini vision ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const body = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ?? "";
  try {
    const parsed = JSON.parse(text) as AnalyseResult;
    return { name: (parsed.name || "Untitled").slice(0, 80), prompt: parsed.prompt || "" };
  } catch {
    // Model returned prose — use it directly as the prompt.
    return { name: opts.tag === "scene" ? "New scene" : "New character", prompt: text.trim() };
  }
}
