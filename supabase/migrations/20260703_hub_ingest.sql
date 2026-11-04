-- Alivio Content Generation Hub — M2 live-product ingest.
-- Tracks when a product's Shopify data was last pulled and its generation
-- state. Non-destructive; safe to run repeatedly.

alter table public.products
  add column if not exists hub_last_scraped timestamptz,
  add column if not exists hub_generation_status text;
