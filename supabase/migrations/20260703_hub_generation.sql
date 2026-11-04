-- Alivio Content Generation Hub — M4 generation queue.
-- One row per image-generation job (template/scene × colour variant × engine).
-- Overnight-capable; individual retry on failure. Non-destructive.

create table if not exists public.hub_generation_jobs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  module text not null default 'product_photos',
  colour_variant text,                       -- COLOUR_VARIANTS key, or null
  engine text not null default 'higgsfield', -- 'higgsfield' | 'nanobanana'
  scene_block_id uuid references public.hub_blocks(id) on delete set null,
  character_block_id uuid references public.hub_blocks(id) on delete set null,
  extra text,                                -- free-text operator direction
  prompt text,                               -- assembled at generate-time
  status text not null default 'queued',     -- queued | generating | done | failed
  attempt int not null default 0,
  image_url text,                            -- result (public URL)
  image_path text,                           -- storage/drive path
  version int not null default 1,            -- regenerate lineage (M5)
  parent_job_id uuid references public.hub_generation_jobs(id) on delete set null,
  approved boolean not null default false,   -- M5/M6
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hub_gen_jobs_product_idx
  on public.hub_generation_jobs (store_id, product_id, created_at desc);

create index if not exists hub_gen_jobs_status_idx
  on public.hub_generation_jobs (status, created_at);
