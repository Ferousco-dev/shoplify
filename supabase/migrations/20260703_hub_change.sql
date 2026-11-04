-- Alivio Content Generation Hub — M7 change detection.
-- Stores the old-vs-new field summary when a tracked Shopify field changes
-- after a product was Completed. Non-destructive.

alter table public.products
  add column if not exists hub_change_summary jsonb not null default '[]'::jsonb;
