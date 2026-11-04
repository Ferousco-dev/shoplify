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
    console.log("📄 Adding missing columns to public.hub_generation_jobs table...");
    await client.query(`
      ALTER TABLE public.hub_generation_jobs
        ADD COLUMN IF NOT EXISTS template_block_id UUID REFERENCES public.hub_blocks(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS aspect_ratio TEXT,
        ADD COLUMN IF NOT EXISTS script TEXT;
    `);
    console.log("✅ Successfully added template_block_id, aspect_ratio, and script columns!");

    // Verify
    const res = await client.query(`
      SELECT column_name, data_type 
      FROM information_schema.columns 
      WHERE table_name = 'hub_generation_jobs' 
        AND column_name IN ('template_block_id', 'aspect_ratio', 'script')
      ORDER BY column_name;
    `);
    console.log("📊 Verified columns in hub_generation_jobs table:", res.rows);
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error("❌ Migration failed:", err.message);
  process.exit(1);
});
