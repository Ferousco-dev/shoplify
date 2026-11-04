import { NextResponse, after } from "next/server";
import { requireStore } from "@/lib/session";
import { planAirtableImport, ingestAirtableRecord } from "@/lib/hub/airtable-import";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Preview: how many Airtable rows are new / already imported. Read-only. */
export async function GET() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  try {
    const res = await planAirtableImport(auth.storeId);
    if (!res.config) {
      return NextResponse.json({ configured: false });
    }
    const { plan } = res;
    return NextResponse.json({
      configured: true,
      total: plan.total,
      withUrls: plan.withUrls,
      alreadyImported: plan.alreadyImported,
      newCount: plan.toImport.length,
      cappedAt: plan.cappedAt,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

/** Import the new rows: bind, scrape, and start generation for each. */
export async function POST() {
  const auth = await requireStore();
  if ("error" in auth) return NextResponse.json({ error: auth.error }, { status: auth.status });

  let planned;
  try {
    planned = await planAirtableImport(auth.storeId);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
  if (!planned.config) {
    return NextResponse.json(
      { error: "Airtable isn't connected — add your PAT, base and table in Settings first." },
      { status: 400 },
    );
  }

  const { plan } = planned;
  const storeId = auth.storeId;

  // Scraping each row takes a while and hits rate-limited actors — do it
  // sequentially in the background so one failure doesn't sink the batch and
  // the request returns immediately with what was queued.
  after(async () => {
    let ok = 0;
    let failed = 0;
    for (const record of plan.toImport) {
      try {
        await ingestAirtableRecord(storeId, record);
        ok++;
      } catch (e) {
        failed++;
        console.error(`[airtable-import] record ${record.id} failed:`, (e as Error).message);
      }
    }
    console.log(`[airtable-import] batch done for store=${storeId}: ${ok} ok, ${failed} failed`);
  });

  return NextResponse.json({
    ok: true,
    importing: plan.toImport.length,
    alreadyImported: plan.alreadyImported,
    total: plan.total,
    cappedAt: plan.cappedAt,
  });
}
