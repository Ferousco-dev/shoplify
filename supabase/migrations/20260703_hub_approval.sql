-- Alivio Content Generation Hub — M6 approval pipeline.
-- Tracks alt text, Shopify push state, and exported renditions per image.
-- Non-destructive; safe to run repeatedly.

alter table public.hub_generation_jobs
  add column if not exists alt_text text,
  add column if not exists pushed_at timestamptz,
  add column if not exists shopify_media_id text,
  add column if not exists renditions jsonb not null default '[]'::jsonb;
