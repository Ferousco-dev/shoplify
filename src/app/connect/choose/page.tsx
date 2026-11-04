import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { AlivioLockup } from "@/components/brand/alivio-lockup";
import StorePicker from "@/components/StorePicker";

/**
 * "Which store do you want to work on?"
 *
 * Only ever lists stores approved in THIS browser, read from the session
 * cookie. Listing the stores table would show one merchant another merchant's
 * shops, which is the leak /api/stores was already fixed for.
 */
export default async function ChooseStorePage({
  searchParams,
}: {
  searchParams: Promise<{ missing_scopes?: string; connected?: string }>;
}) {
  const session = await getSession();
  const shops = session.connectedShops ?? [];

  if (shops.length === 0) redirect("/connect");
  if (shops.length === 1) redirect("/dashboard");

  const sp = await searchParams;
  const missing = (sp.missing_scopes ?? "").split(",").filter(Boolean);

  return (
    <main className="min-h-dvh bg-background flex flex-col items-center justify-center px-md py-xl">
      <div className="w-full max-w-[460px] flex flex-col items-center">
        <div className="mb-xl"><AlivioLockup size="lg" /></div>

        <div className="w-full rounded-3xl border border-border/40 bg-warm-white shadow-card p-lg sm:p-xl">
          <div className="text-center mb-lg">
            <h1 className="font-section-heading text-section-heading text-text-primary">
              Which store?
            </h1>
            <p className="font-ui-label text-ui-label text-text-muted mt-xs leading-relaxed">
              You can switch at any time from Settings.
            </p>
          </div>

          {/*
            A short token looks exactly like success and only surfaces later as
            a blank product page, so it is said here, plainly, while the person
            who can fix it is still on the screen.
          */}
          {missing.length > 0 && (
            <div
              role="alert"
              className="mb-md rounded-xl border border-warning/30 bg-warning-container/50
                         px-md py-sm text-sm text-on-warning-container leading-snug"
            >
              <strong>{sp.connected}</strong> connected without{" "}
              {missing.join(", ")}. Product pages may not fill in until that is granted.
            </div>
          )}

          <StorePicker shops={session.connectedShops ?? []} current={session.shopDomain} />
        </div>

        <a
          href="/connect"
          className="mt-lg text-sm text-text-muted hover:text-primary transition-colors"
        >
          Connect another store
        </a>
      </div>
    </main>
  );
}
