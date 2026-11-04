/**
 * Hub notifications — "image generated", "images ready for review", and
 * "images pushed to Shopify" (per spec + client update).
 *
 * Two channels, both optional and independent:
 *  - Device PUSH via ntfy.sh: set HUB_NTFY_TOPIC to a private topic string;
 *    the client installs the free ntfy app and subscribes to that topic —
 *    notifications arrive on her phone even when she's not on the website.
 *  - Email via Resend: RESEND_API_KEY + HUB_NOTIFY_EMAIL.
 *
 * Unconfigured channels log and no-op so the flow is never blocked.
 */

export type HubEvent = "image_generated" | "images_ready" | "images_pushed";

const COPY: Record<
  HubEvent,
  (t: string, n?: number, detail?: string) => { subject: string; html: string; push: string }
> = {
  image_generated: (title, n, detail) => ({
    subject: `${title} — ${detail ?? "image"} generated`,
    html: `<p><strong>${title}</strong>: ${detail ?? "an image"} just finished generating${n != null ? ` (${n} done so far)` : ""}.</p>`,
    push: `🖼 ${title}: ${detail ?? "image"} generated${n != null ? ` (${n} done)` : ""}`,
  }),
  images_ready: (title) => ({
    subject: `${title} — images ready for review`,
    html: `<p><strong>${title}</strong> has finished generating.</p><p>Open the Product to review, edit, and approve the images.</p>`,
    push: `✅ ${title}: full image set ready for review`,
  }),
  images_pushed: (title, n) => ({
    subject: `${title} — ${n ?? ""} image(s) pushed to Shopify`,
    html: `<p><strong>${title}</strong> — ${n ?? "the approved"} image(s) are now live on your Shopify product.</p>`,
    push: `🚀 ${title}: ${n ?? "approved"} image(s) pushed to Shopify`,
  }),
};

// Per-image events go to device push only (21 emails per product would be
// spam); batch-level events go to both channels.
const EMAIL_EVENTS: HubEvent[] = ["images_ready", "images_pushed"];

export async function notifyHub(
  event: HubEvent,
  opts: { productTitle: string; count?: number; detail?: string; storeId?: string }
): Promise<void> {
  // Per-image "generated" pings are OFF by default: up to 21 pop-ups per product
  // got in the way of using the tool (client request). Batch-level events
  // (images ready, pushed) still notify. HUB_NOTIFY_PER_IMAGE=1 turns them back on.
  if (event === "image_generated" && process.env.HUB_NOTIFY_PER_IMAGE !== "1") return;

  const { subject, html, push } = COPY[event](opts.productTitle, opts.count, opts.detail);

  // Device push (Firebase Cloud Messaging) — browser push notifications on her
  // phone/desktop even when the website is closed. Registered per store.
  if (opts.storeId) {
    try {
      const { sendFcmToStore } = await import("@/lib/hub/fcm");
      await sendFcmToStore(opts.storeId, { title: subject, body: push, link: "/dashboard/hub" });
    } catch (e) {
      console.error(`[hub-notify] fcm ${event} failed:`, (e as Error).message);
    }
  }

  // Device push (ntfy.sh)
  const topic = process.env.HUB_NTFY_TOPIC;
  if (topic) {
    try {
      await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: "POST",
        headers: {
          Title: subject.slice(0, 120),
          Priority: event === "image_generated" ? "low" : "default",
        },
        body: push,
      });
    } catch (e) {
      console.error(`[hub-notify] ntfy ${event} failed:`, (e as Error).message);
    }
  }

  // Email (Resend). Recipient: the store's own notification email (set by the
  // client in Settings) first, HUB_NOTIFY_EMAIL env as fallback.
  const key = process.env.RESEND_API_KEY;
  let to = process.env.HUB_NOTIFY_EMAIL;
  if (opts.storeId) {
    try {
      const { supabaseAdmin } = await import("@/lib/supabase-admin");
      const { data } = await supabaseAdmin
        .from("store_integrations")
        .select("config")
        .eq("store_id", opts.storeId)
        .eq("integration_type", "notify")
        .maybeSingle();
      const email = (data?.config as { email?: string } | null)?.email;
      if (email) to = email;
    } catch {
      /* fall back to env */
    }
  }
  const from = process.env.HUB_NOTIFY_FROM || "Alivio Hub <onboarding@resend.dev>";
  if (key && to && EMAIL_EVENTS.includes(event)) {
    try {
      await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, subject, html }),
      });
    } catch (e) {
      console.error(`[hub-notify] email ${event} failed:`, (e as Error).message);
    }
  }

  if (!topic && (!key || !to)) {
    console.log(`[hub-notify] ${event}: "${opts.productTitle}" (no channel configured)`);
  }
}
