-- Alivio Content Generation Hub — CSV bulk import.
--
-- A CSV of supplier links becomes a queue that is worked ONE PRODUCT AT A TIME:
-- scrape → generate the 21-shot set → land in Image Review (awaiting approval)
-- → notify → start the next row. Reviewing is never a blocker; the queue keeps
-- moving so an overnight batch finishes unattended.
--
-- Non-destructive; safe to run repeatedly.

create table if not exists public.hub_import_batches (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null,
  filename    text,
  total       integer not null default 0,
  -- running | done | cancelled
  status      text not null default 'running',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.hub_import_rows (
  id            uuid primary key default gen_random_uuid(),
  batch_id      uuid not null references public.hub_import_batches(id) on delete cascade,
  store_id      uuid not null,
  position      integer not null,
  title         text,
  url_1688      text,
  url_amazon    text,
  url_supplier  text,
  product_id    uuid,
  -- pending | ingesting | generating | ready | failed | cancelled
  status        text not null default 'pending',
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists hub_import_rows_batch_idx
  on public.hub_import_rows (batch_id, position);

create index if not exists hub_import_rows_store_status_idx
  on public.hub_import_rows (store_id, status);

-- The runner looks up the owning row when a product finishes generating.
create index if not exists hub_import_rows_product_idx
  on public.hub_import_rows (product_id);

create index if not exists hub_import_batches_store_idx
  on public.hub_import_batches (store_id, status);
