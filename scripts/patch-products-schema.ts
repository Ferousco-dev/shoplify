import { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config({ path: ".env" });

const connectionString =
  process.env.DATABASE_URL_DIRECT ||
  process.env.NEON_DATABASE_URL ||
  process.env.DATABASE_URL ||
  process.env.DATABASE_URL_POOLED;

if (!connectionString) {
  console.error("❌ Error: No database connection string found in environment.");
  process.exit(1);
}

const cleanUrl = connectionString
  .replace(/^postgresql\+asyncpg:\/\//, "postgresql://")
  .replace(/^postgresql\+psycopg2:\/\//, "postgresql://");

const pool = new Pool({
  connectionString: cleanUrl,
  ssl: { rejectUnauthorized: false },
});

async function run() {
  console.log("🔌 Connecting to Neon PostgreSQL...");
  const client = await pool.connect();
  try {
    console.log("📄 Adding missing columns to public.products table...");
    await client.query(`
      ALTER TABLE public.products
        ADD COLUMN IF NOT EXISTS hub_last_scraped TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS status TEXT,
        ADD COLUMN IF NOT EXISTS category TEXT;
    `);
    console.log("✅ Successfully added hub_last_scraped, status, and category columns!");

    // Verify
    const res = await client.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'products' AND column_name IN ('hub_last_scraped', 'status', 'category')
      ORDER BY column_name;
    `);
    console.log("📊 Verified columns in products table:", res.rows);
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error("❌ Migration failed:", err.message);
  process.exit(1);
});
