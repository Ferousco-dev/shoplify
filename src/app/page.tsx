import { redirect } from "next/navigation";
import Link from "next/link";
import { getSession, LOCAL_MODE } from "@/lib/session";
import ConnectForm from "@/components/ConnectForm";

/**
 * The wordmark, drawn rather than loaded. logo.png is a pale glow on a
 * transparent background and all but vanished on the cream page.
 */
function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2 text-primary" aria-label="Alivio Plus">
      <svg viewBox="0 0 48 20" className="h-5 w-auto" aria-hidden="true">
        <path d="M2 13c9-9 22-10 44-6-16-1-27 2-37 10" fill="currentColor" opacity="0.35" />
        <path d="M8 16c10-7 21-8 34-7-12 1-21 4-29 9" fill="currentColor" />
      </svg>
      <span className="font-section-heading text-lg tracking-tight text-text-primary">Alivio Plus</span>
    </span>
  );
}

function Step({ n, title, done }: { n: string; title: string; done?: boolean }) {
  return (
    <li className="flex items-center gap-3">
      <span
        className={
          "grid h-8 w-8 place-items-center rounded-full text-xs font-semibold " +
          (done ? "bg-primary text-on-primary" : "border border-primary/30 bg-white/70 text-primary")
        }
      >
        {n}
      </span>
      <span className="text-sm text-text-primary/80">{title}</span>
    </li>
  );
}

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ localerror?: string; logged_out?: string }>;
}) {
  const sp = await searchParams;
  const isLoggedOut = sp.logged_out === "1";

  const s = await getSession();
  if (s.shopDomain && !isLoggedOut) redirect("/dashboard");

  // LOCAL_MODE: skip the manual "Enter local test mode" step, auto-provision
  // the local store and go straight to the dashboard. (?localerror=1 avoids a
  // loop if provisioning ever fails, showing the normal connect screen instead.)
  if (LOCAL_MODE && !sp.localerror && !isLoggedOut) redirect("/api/local/enter");

  return (
    <div className="relative min-h-dvh overflow-hidden bg-background flex flex-col">
      {/* ── Background: soft brand light and the swoosh, nothing to read ── */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 -left-32 h-[34rem] w-[34rem] rounded-full bg-primary-fixed/60 blur-3xl" />
        <div className="absolute -bottom-48 -right-40 h-[38rem] w-[38rem] rounded-full bg-tertiary-container/30 blur-3xl" />
        <div className="absolute top-1/3 right-1/4 h-72 w-72 rounded-full bg-sand/60 blur-3xl" />
        <svg className="absolute inset-x-0 bottom-0 h-64 w-full text-primary" viewBox="0 0 1440 260" preserveAspectRatio="none">
          <path d="M0 190 C 320 90, 620 250, 940 150 S 1300 70, 1440 120" fill="none" stroke="currentColor" strokeOpacity="0.12" strokeWidth="2" />
          <path d="M0 230 C 360 140, 700 280, 1020 190 S 1340 120, 1440 160" fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="2" />
        </svg>
      </div>

      {/* ── Nav ── */}
      <header className="relative z-10 flex items-center justify-between px-md sm:px-xl py-md">
        <Wordmark />
        <Link
          href="/tutorial"
          className="inline-flex items-center gap-xs text-sm text-text-muted hover:text-primary transition-colors"
        >
          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>play_circle</span>
          <span className="hidden sm:inline">Watch how it works</span>
          <span className="sm:hidden">Tutorial</span>
        </Link>
      </header>

      {/* ── Steps, top left ── */}
      <ol className="z-10 hidden lg:flex flex-col gap-3 absolute top-28 left-xl">
        <Step n="1" title="Connect your store" done />
        <Step n="2" title="Paste a product link" />
      </ol>

      {/* ── The form ── */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-md py-xl">
        <div className="w-full max-w-sm rounded-3xl border border-white/70 bg-white/80 p-lg sm:p-xl shadow-card backdrop-blur-sm">
          <h1 className="font-section-heading text-2xl text-text-primary mb-lg">Connect your store</h1>
          <ConnectForm />
        </div>
      </main>

      {/* ── Steps, bottom right ── */}
      <ol className="z-10 hidden lg:flex flex-col gap-3 absolute bottom-xl right-xl">
        <Step n="3" title="Approve the angles" />
        <Step n="4" title="Publish to Shopify" />
      </ol>

      {/* Phones: the four steps in one quiet row under the form. */}
      <ol className="relative z-10 lg:hidden flex flex-wrap justify-center gap-x-md gap-y-xs px-md pb-lg text-xs text-text-muted">
        <li>1 Connect</li>
        <li>2 Paste a link</li>
        <li>3 Approve</li>
        <li>4 Publish</li>
      </ol>
    </div>
  );
}
