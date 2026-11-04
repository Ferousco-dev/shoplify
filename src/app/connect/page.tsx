import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { AlivioLockup } from "@/components/brand/alivio-lockup";
import ShopifyLogin from "@/components/ShopifyLogin";

/**
 * Sign in.
 *
 * Deliberately outside the dashboard layout, so there is no sidebar and no
 * navigation: someone who has not connected a store yet cannot use any of it,
 * and showing it only invites clicks that go nowhere. One card, centred, one
 * thing to do.
 */
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; from?: string }>;
}) {
  const session = await getSession();
  if (session.shopDomain) redirect("/dashboard");

  const sp = await searchParams;

  return (
    <main className="min-h-dvh bg-background flex flex-col items-center justify-center px-md py-xl">
      <div className="w-full max-w-[420px] flex flex-col items-center">
        <div className="mb-xl"><AlivioLockup size="lg" /></div>

        <div className="w-full rounded-3xl border border-border/40 bg-warm-white shadow-card p-lg sm:p-xl">
          <div className="text-center mb-lg">
            <h1 className="font-section-heading text-section-heading text-text-primary">
              Connect your store
            </h1>
            <p className="font-ui-label text-ui-label text-text-muted mt-xs leading-relaxed">
              Sign in through Shopify. There is no token to create and nothing to copy.
            </p>
          </div>

          {sp.error && (
            <div
              role="alert"
              className="mb-md rounded-xl border border-error/30 bg-error-container/60
                         px-md py-sm text-sm text-on-error-container leading-snug"
            >
              {sp.error}
            </div>
          )}

          <ShopifyLogin />
        </div>

        <p className="mt-lg text-center text-xs text-text-muted/80 leading-relaxed max-w-[340px]">
          We ask for access to products, files and themes. Nothing else, and never
          your orders or customers.
        </p>
      </div>
    </main>
  );
}
