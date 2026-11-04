import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { AlivioMark } from "@/components/brand/alivio-mark";

/**
 * Public tutorial, mirrors the REAL in-app flow (connect → add a supplier
 * link → auto-generate → review → push). No CSV, no manual-token narrative,
 * no third-party video: the connection is domain-only and everything here
 * points at a real place in the app.
 */
const STEPS = [
  {
    n: 1,
    icon: "storefront",
    title: "Connect your Shopify store",
    body: "Paste your store domain, we connect securely through the Alivio Shopify app, so there’s no access token to create or copy.",
  },
  {
    n: 2,
    icon: "add_photo_alternate",
    title: "Add a product",
    body: "Paste a 1688, Amazon, or any other supplier link and hit Start. We scrape the photos, size and SKU, and the full image set starts generating on its own.",
  },
  {
    n: 3,
    icon: "checklist",
    title: "Review the images",
    body: "Open the product to watch each studio, lifestyle and UGC shot land. Approve the ones you love and regenerate the rest, no design skills needed.",
  },
  {
    n: 4,
    icon: "rocket_launch",
    title: "Review the copy and push",
    body: "The Preview shows the whole listing, title, description and copy, before it goes live. Draft to Shopify saves it for review; Post to Shopify makes it live.",
  },
];

export default function TutorialPage() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-border bg-surface-container-lowest">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Link
            href="/"
            className="flex items-center gap-2 text-sm text-text-muted hover:text-text-primary transition-colors"
          >
            <Icon name="chevron_left" size={16} aria-hidden="true" />
            Back
          </Link>
          <Link href="/" className="flex items-center gap-sm">
            <AlivioMark className="w-8 h-8" />
            <span className="font-section-heading text-lg text-primary font-semibold leading-none hidden sm:block">
              Alivio Plus
            </span>
          </Link>
          <div className="w-24" />
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-8">
        <div className="mb-8">
          <h1 className="font-section-heading text-2xl mb-2 text-text-primary">
            How Alivio Studio works
          </h1>
          <p className="text-text-muted">
            Four steps from an empty store to a full set of on-brand product images and copy.
          </p>
        </div>

        <ol className="flex flex-col gap-md">
          {STEPS.map((s) => (
            <li
              key={s.n}
              className="rounded-2xl border border-border/40 bg-warm-white shadow-sm p-lg"
            >
              <div className="flex items-start gap-md">
                <span className="w-11 h-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center flex-shrink-0 font-section-heading">
                  {s.n}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-xs">
                    <Icon name={s.icon} size={18} className="text-primary" aria-hidden="true" />
                    <h2 className="font-section-heading text-base text-text-primary">{s.title}</h2>
                  </div>
                  <p className="font-ui-label text-ui-label text-text-muted mt-xs">{s.body}</p>
                </div>
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-8 flex flex-wrap items-center gap-md">
          <Link
            href="/dashboard/hub/new"
            className="inline-flex items-center gap-xs rounded-full bg-primary px-lg py-sm font-ui-label text-ui-label text-warm-white hover:bg-primary/90 transition-colors"
          >
            Add your first product
            <Icon name="arrow_forward" size={16} aria-hidden="true" />
          </Link>
          <Link
            href="/dashboard/guide"
            className="inline-flex items-center gap-xs font-ui-label text-ui-label text-primary hover:underline"
          >
            Open the full getting-started guide
            <Icon name="arrow_forward" size={16} aria-hidden="true" />
          </Link>
        </div>
      </main>
    </div>
  );
}
