import dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

import { getDbPool } from "../src/lib/neon-client";
import { S3Client, ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";

async function clearFailedProducts() {
  const p = getDbPool();

  console.log("🔍 Scanning for failed products and jobs...");

  // 1. Find products that have failed jobs
  const { rows: failedJobs } = await p.query(
    "SELECT DISTINCT product_id FROM hub_generation_jobs WHERE status = 'failed'"
  );

  const productIds = failedJobs.map((r) => r.product_id).filter(Boolean);
  console.log(`Found ${productIds.length} product(s) with failed jobs:`, productIds);

  if (productIds.length === 0) {
    console.log("No failed products found.");
    await p.end();
    return;
  }

  // 2. Clear from database tables
  for (const pid of productIds) {
    console.log(`\n🗑️ Cleaning up DB records for product ${pid}...`);

    const delJobs = await p.query(
      "DELETE FROM hub_generation_jobs WHERE product_id = $1",
      [pid]
    );
    console.log(`  - Deleted ${delJobs.rowCount ?? 0} rows from hub_generation_jobs`);

    const delAssets = await p.query(
      "DELETE FROM product_assets WHERE product_id = $1",
      [pid]
    );
    console.log(`  - Deleted ${delAssets.rowCount ?? 0} rows from product_assets`);

    const delRows = await p.query(
      "DELETE FROM hub_import_rows WHERE product_id = $1",
      [pid]
    );
    console.log(`  - Deleted ${delRows.rowCount ?? 0} rows from hub_import_rows`);

    const delProd = await p.query(
      "DELETE FROM products WHERE id = $1",
      [pid]
    );
    console.log(`  - Deleted ${delProd.rowCount ?? 0} rows from products`);
  }

  // 3. Clear Cloudflare R2 storage
  try {
    const accountId = process.env.R2_ACCOUNT_ID;
    const accessKeyId = process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
    const bucket = process.env.R2_BUCKET_NAME || "alivous";

    if (accountId && accessKeyId && secretAccessKey) {
      console.log(`\n☁️ Checking Cloudflare R2 bucket "${bucket}" for product storage...`);
      const s3 = new S3Client({
        region: "auto",
        endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
      });

      const listRes = await s3.send(new ListObjectsV2Command({ Bucket: bucket }));
      if (listRes.Contents && listRes.Contents.length > 0) {
        const keysToDelete = listRes.Contents
          .filter((c) => c.Key && productIds.some((pid) => c.Key!.includes(pid)))
          .map((c) => ({ Key: c.Key! }));

        if (keysToDelete.length > 0) {
          console.log(`  Deleting ${keysToDelete.length} files from R2...`);
          await s3.send(
            new DeleteObjectsCommand({
              Bucket: bucket,
              Delete: { Objects: keysToDelete },
            })
          );
          console.log("  ✅ R2 files deleted successfully.");
        } else {
          console.log("  No files in R2 matched the cleared product IDs.");
        }
      } else {
        console.log("  R2 bucket is empty (0 objects).");
      }
    }
  } catch (err: any) {
    console.warn("  R2 cleanup warning:", err.message);
  }

  // 4. Verify counts
  const { rows: remainingProds } = await p.query("SELECT count(*) FROM products");
  const { rows: remainingJobs } = await p.query("SELECT count(*) FROM hub_generation_jobs");
  console.log(`\n📊 Final DB state:`);
  console.log(`  - Products remaining: ${remainingProds[0].count}`);
  console.log(`  - Jobs remaining: ${remainingJobs[0].count}`);

  await p.end();
  console.log("\n✨ Cleanup complete!");
}

clearFailedProducts().catch((e) => {
  console.error("❌ Cleanup failed:", e);
  process.exit(1);
});
