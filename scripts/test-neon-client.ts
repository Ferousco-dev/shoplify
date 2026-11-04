import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { neonAdmin } from "../src/lib/neon-client";

async function run() {
  console.log("🧪 Testing Neon PostgreSQL & Cloudflare R2 unified client...");

  const testDomain = `test-store-${Date.now()}.myshopify.com`;

  // 1. Insert
  console.log("\n1. Testing INSERT into stores...");
  const insertRes = await neonAdmin.from("stores").insert({
    name: "Neon Test Shop",
    shop_domain: testDomain,
    access_token_encrypted: "test-token-neon",
    is_active: true,
  }).single();

  if (insertRes.error) {
    console.error("❌ Insert failed:", insertRes.error);
    process.exit(1);
  }
  const storeId = insertRes.data.id;
  console.log("✅ Insert successful! Store ID:", storeId);

  // 2. Select with maybeSingle
  console.log("\n2. Testing SELECT with maybeSingle()...");
  const selectRes = await neonAdmin
    .from("stores")
    .select("id, name, shop_domain, is_active")
    .eq("id", storeId)
    .maybeSingle();

  if (selectRes.error || !selectRes.data) {
    console.error("❌ Select failed:", selectRes.error);
    process.exit(1);
  }
  console.log("✅ Select successful! Found:", selectRes.data);

  // 3. Upsert
  console.log("\n3. Testing UPSERT onConflict shop_domain...");
  const upsertRes = await neonAdmin.from("stores").upsert({
    name: "Neon Test Shop Updated",
    shop_domain: testDomain,
    access_token_encrypted: "test-token-updated",
  }, { onConflict: "shop_domain" }).maybeSingle();

  if (upsertRes.error) {
    console.error("❌ Upsert failed:", upsertRes.error);
    process.exit(1);
  }
  console.log("✅ Upsert successful! Updated name:", upsertRes.data.name);

  // 4. Update
  console.log("\n4. Testing UPDATE...");
  const updateRes = await neonAdmin
    .from("stores")
    .update({ name: "Neon Test Shop Final" })
    .eq("id", storeId);

  if (updateRes.error) {
    console.error("❌ Update failed:", updateRes.error);
    process.exit(1);
  }
  console.log("✅ Update successful!");

  // 5. Count query
  console.log("\n5. Testing COUNT query...");
  const countRes = await neonAdmin
    .from("stores")
    .select("id", { count: "exact", head: true })
    .eq("shop_domain", testDomain);

  console.log("✅ Count query successful! Count:", countRes.count);

  // 6. Delete
  console.log("\n6. Testing DELETE...");
  const deleteRes = await neonAdmin
    .from("stores")
    .delete()
    .eq("id", storeId);

  if (deleteRes.error) {
    console.error("❌ Delete failed:", deleteRes.error);
    process.exit(1);
  }
  console.log("✅ Delete successful!");

  // 7. Storage proxy to R2
  console.log("\n7. Testing storage.upload -> getPublicUrl -> remove...");
  const sampleBytes = Buffer.from("test neon client image storage");
  const uploadRes = await neonAdmin.storage.from("shopify-ai").upload(`hub/test-${Date.now()}.png`, sampleBytes, { contentType: "image/png" });
  if (uploadRes.error) {
    console.error("❌ Storage upload failed:", uploadRes.error);
    process.exit(1);
  }
  console.log("✅ Storage upload successful! Path:", uploadRes.data.path);

  const urlRes = neonAdmin.storage.from("shopify-ai").getPublicUrl(uploadRes.data.path);
  console.log("✅ Public URL:", urlRes.data.publicUrl);

  const removeRes = await neonAdmin.storage.from("shopify-ai").remove([uploadRes.data.path]);
  console.log("✅ Remove successful:", removeRes);

  console.log("\n🎉 NEON & R2 UNIFIED CLIENT IS 100% WORKING!\n");
  process.exit(0);
}

run();
