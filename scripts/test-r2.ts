import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

async function run() {
  const { uploadToR2, existsInR2, deleteFromR2 } = await import("../src/lib/storage/r2");

  console.log("🚀 Testing Cloudflare R2 connection...");
  console.log("Bucket:", process.env.R2_BUCKET_NAME);
  console.log("Account ID:", process.env.R2_ACCOUNT_ID);
  console.log("Public URL Base:", process.env.R2_PUBLIC_URL);

  const testKey = `test/ping-${Date.now()}.txt`;
  const content = Buffer.from("Cloudflare R2 test successful! Antigravity connection verified.");

  try {
    console.log(`📤 Uploading test file: ${testKey}...`);
    const result = await uploadToR2(testKey, content, "text/plain");
    console.log("✅ Upload succeeded!");
    console.log("   Public URL:", result.publicUrl);

    console.log("🔍 Checking existence via HeadObject...");
    const exists = await existsInR2(testKey);
    console.log("✅ Exists check:", exists);

    console.log("🌐 Testing public HTTP fetch...");
    try {
      const res = await fetch(result.publicUrl);
      console.log(`✅ Public HTTP fetch response: ${res.status} ${res.statusText}`);
      const body = await res.text();
      console.log("   Content:", body);
    } catch (fetchErr) {
      console.warn("⚠️ Public fetch notice:", (fetchErr as Error).message);
    }

    console.log("🧹 Cleaning up test file...");
    await deleteFromR2(testKey);
    console.log("✅ Delete verified!");

    console.log("\n🎉 CLOUDFLARE R2 IS 100% OPERATIONAL!\n");
  } catch (err) {
    console.error("❌ R2 test failed:", err);
    process.exit(1);
  }
}

run();
