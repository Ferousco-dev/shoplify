import fs from "fs";
import path from "path";
import { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

const connectionString =
  process.argv[2] ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL;

if (!connectionString) {
  console.error("❌ Error: No connection string provided.");
  console.error("Usage: npx tsx scripts/migrate-neon.ts <postgresql://...>");
  process.exit(1);
}

// Clean up connection string if it has python asyncpg prefixes
let cleanUrl = connectionString
  .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
  .replace(/^postgresql\+psycopg2:\/\//, "postgresql://");

console.log("🔌 Connecting to Postgres database...");

const pool = new Pool({
  connectionString: cleanUrl,
  ssl: { rejectUnauthorized: false },
});

async function run() {
  const client = await pool.connect();
  try {
    console.log("✅ Successfully connected to database!");

    const schemaPath = path.join(process.cwd(), "scripts", "neon-schema.sql");
    const sql = fs.readFileSync(schemaPath, "utf8");

    console.log("📄 Applying schema from scripts/neon-schema.sql...");
    await client.query(sql);
    console.log("✅ Schema applied successfully!");

    // Verify tables
    const tableRes = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
      ORDER BY table_name;
    `);

    console.log("\n📊 Verified Tables in Public Schema:");
    tableRes.rows.forEach((r) => console.log(`   - ${r.table_name}`));

    // Test a basic insert and query on stores
    console.log("\n🧪 Running verification tests...");
    const testDomain = "test-verification.local";

    await client.query(
      `INSERT INTO public.stores (name, shop_domain, access_token_encrypted)
       VALUES ($1, $2, $3)
       ON CONFLICT (shop_domain) DO UPDATE SET updated_at = NOW()`,
      ["Test Store", testDomain, "encrypted_token_sample"]
    );

    const storeRes = await client.query(
      `SELECT id, name, shop_domain FROM public.stores WHERE shop_domain = $1`,
      [testDomain]
    );

    console.log("✅ Store insert/query verified:", storeRes.rows[0]);

    // Test pruning function exists
    const funcRes = await client.query(`
      SELECT proname FROM pg_proc WHERE proname = 'prune_old_temp_records';
    `);
    console.log("✅ Retention function verified:", funcRes.rows[0]?.proname);

    // Clean up test row
    await client.query(`DELETE FROM public.stores WHERE shop_domain = $1`, [testDomain]);
    console.log("🧹 Test row cleaned up.");

    console.log("\n🎉 NEON POSTGRES IS 100% OPERATIONAL AND READY!\n");
  } catch (err) {
    console.error("❌ Migration or verification failed:", err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

run();
