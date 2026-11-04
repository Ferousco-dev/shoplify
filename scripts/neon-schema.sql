-- ============================================================================
-- Clean Consolidated Schema for Neon PostgreSQL
-- Tables: stores, store_integrations, products, product_assets, hub_blocks,
--         hub_settings, hub_generation_jobs, hub_import_batches, hub_import_rows
-- ============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Stores (Shopify store credentials & domain)
CREATE TABLE IF NOT EXISTS public.stores (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    TEXT NOT NULL,
  shop_domain             TEXT NOT NULL UNIQUE,
  is_active               BOOLEAN NOT NULL DEFAULT true,
  access_token_encrypted  TEXT NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Store Integrations (Airtable, etc.)
CREATE TABLE IF NOT EXISTS public.store_integrations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id         UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  integration_type VARCHAR(64) NOT NULL,
  config           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, integration_type)
);

-- 3. Products
CREATE TABLE IF NOT EXISTS public.products (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id               UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  sku                    TEXT,
  title                  TEXT,
  description_raw        TEXT,
  shopify_product_id     TEXT,
  shopify_handle         TEXT,
  source_url             TEXT,
  source_supplier        TEXT,
  hub_status             TEXT NOT NULL DEFAULT 'draft',
  hub_generation_status  TEXT DEFAULT 'not_started',
  hub_last_scraped       TIMESTAMPTZ,
  category               TEXT,
  status                 TEXT,
  hub_change_summary     JSONB NOT NULL DEFAULT '[]'::jsonb,
  attributes             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, shopify_product_id)
);

CREATE INDEX IF NOT EXISTS products_sku_idx
  ON public.products (store_id, sku)
  WHERE sku IS NOT NULL;

CREATE INDEX IF NOT EXISTS products_hub_status_idx
  ON public.products (store_id, hub_status);

-- 4. Product Assets (Images, renders, references)
CREATE TABLE IF NOT EXISTS public.product_assets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id  UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  public_url  TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'generated', -- 'generated' | 'reference' | 'source'
  slot        TEXT,
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_assets_product_idx
  ON public.product_assets (product_id, kind);

-- 5. Hub Blocks (Scene, character, template blocks)
CREATE TABLE IF NOT EXISTS public.hub_blocks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  tag         TEXT NOT NULL,                       -- 'scene' | 'character' | 'template'
  name        TEXT NOT NULL,
  prompt      TEXT NOT NULL,
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hub_blocks_store_tag_idx
  ON public.hub_blocks (store_id, tag, created_at DESC);

-- 6. Hub Settings
CREATE TABLE IF NOT EXISTS public.hub_settings (
  store_id     UUID PRIMARY KEY REFERENCES public.stores(id) ON DELETE CASCADE,
  brand_block  TEXT,
  config       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Hub Generation Jobs
CREATE TABLE IF NOT EXISTS public.hub_generation_jobs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id            UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  product_id          UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  module              TEXT NOT NULL DEFAULT 'product_photos',
  colour_variant      TEXT,
  engine              TEXT NOT NULL DEFAULT 'higgsfield',
  scene_block_id      UUID REFERENCES public.hub_blocks(id) ON DELETE SET NULL,
  character_block_id  UUID REFERENCES public.hub_blocks(id) ON DELETE SET NULL,
  template_block_id   UUID REFERENCES public.hub_blocks(id) ON DELETE SET NULL,
  aspect_ratio        TEXT,
  script              TEXT,
  extra               TEXT,
  prompt              TEXT,
  status              TEXT NOT NULL DEFAULT 'queued', -- 'queued' | 'generating' | 'done' | 'failed'
  attempt             INT NOT NULL DEFAULT 0,
  image_url           TEXT,
  image_path          TEXT,
  version             INT NOT NULL DEFAULT 1,
  parent_job_id       UUID REFERENCES public.hub_generation_jobs(id) ON DELETE SET NULL,
  approved            BOOLEAN NOT NULL DEFAULT false,
  error               TEXT,
  alt_text            TEXT,
  pushed_at           TIMESTAMPTZ,
  shopify_media_id    TEXT,
  renditions          JSONB NOT NULL DEFAULT '[]'::jsonb,
  qa                  JSONB,
  qa_pass             BOOLEAN,
  qa_score            SMALLINT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hub_generation_jobs_lookup_idx
  ON public.hub_generation_jobs (product_id, module, version DESC);

CREATE INDEX IF NOT EXISTS hub_generation_jobs_qa_pass_idx
  ON public.hub_generation_jobs (product_id, status, qa_pass);

-- 8. CSV Import Batches
CREATE TABLE IF NOT EXISTS public.hub_import_batches (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id    UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  filename    TEXT,
  total       INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'running', -- 'running' | 'done' | 'cancelled'
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hub_import_batches_store_idx
  ON public.hub_import_batches (store_id, status);

-- 9. CSV Import Rows
CREATE TABLE IF NOT EXISTS public.hub_import_rows (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id      UUID NOT NULL REFERENCES public.hub_import_batches(id) ON DELETE CASCADE,
  store_id      UUID NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  title         TEXT,
  url_1688      TEXT,
  url_amazon    TEXT,
  url_supplier  TEXT,
  product_id    UUID REFERENCES public.products(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'ingesting' | 'generating' | 'ready' | 'failed' | 'cancelled'
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hub_import_rows_batch_idx
  ON public.hub_import_rows (batch_id, position);

CREATE INDEX IF NOT EXISTS hub_import_rows_store_status_idx
  ON public.hub_import_rows (store_id, status);

CREATE INDEX IF NOT EXISTS hub_import_rows_product_idx
  ON public.hub_import_rows (product_id);

-- 10. Data Retention Routine (Prune temporary generation jobs > 7 days)
CREATE OR REPLACE FUNCTION prune_old_temp_records()
RETURNS void AS $$
BEGIN
  -- Delete unapproved jobs older than 7 days
  DELETE FROM public.hub_generation_jobs
  WHERE approved = false
    AND status IN ('failed', 'done')
    AND created_at < NOW() - INTERVAL '7 days';

  -- Delete completed import batches older than 14 days
  DELETE FROM public.hub_import_batches
  WHERE status IN ('done', 'cancelled')
    AND created_at < NOW() - INTERVAL '14 days';
END;
$$ LANGUAGE plpgsql;
