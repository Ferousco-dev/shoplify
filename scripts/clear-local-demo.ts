import { supabaseAdmin } from "../src/lib/supabase-admin";
import { ensureLocalStore } from "../src/lib/session";

const DEMO_IDS = [
  "92857157-4628-4000-8000-000000000001",
  "82346388-2861-4000-8000-000000000002",
  "71839204-5192-4000-8000-000000000003",
];

async function clear() {
  console.log("Clearing local demo products and jobs...");
  const storeId = await ensureLocalStore();

  for (const id of DEMO_IDS) {
    await supabaseAdmin
      .from("hub_generation_jobs")
      .delete()
      .eq("product_id", id);

    await supabaseAdmin
      .from("products")
      .delete()
      .eq("id", id)
      .eq("store_id", storeId);
  }

  console.log("✅ Cleared demo products and jobs for local store.");
}

clear().catch(console.error);
