-- Alivio Content Generation Hub — M1 foundation.
-- Adds SKU (the Hub's primary lookup key) and hub_status (the 7-state flow)
-- to the existing products table. Non-destructive; safe to run repeatedly.

alter table public.products
  add column if not exists sku text,
  add column if not exists hub_status text not null default 'draft';

-- All Hub lookups are by SKU. Partial index keeps it lean (skus are sparse
-- until backfilled from Shopify).
create index if not exists products_sku_idx
  on public.products (store_id, sku)
  where sku is not null;

-- The Hub landing page groups by hub_status.
create index if not exists products_hub_status_idx
  on public.products (store_id, hub_status);
