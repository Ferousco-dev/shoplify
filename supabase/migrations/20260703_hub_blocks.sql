-- Alivio Content Generation Hub — M3 modular block system.
-- Scene / Character / PeelKit-template library entries the client saves by
-- paste, plus per-store Hub settings (Brand Block + Auto-Run config).
-- Non-destructive; safe to run repeatedly.

create table if not exists public.hub_blocks (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  tag text not null,                       -- 'scene' | 'character' | 'template'
  name text not null,
  prompt text not null,
  meta jsonb not null default '{}'::jsonb,  -- e.g. { soul_id, thumbnail_url }
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hub_blocks_store_tag_idx
  on public.hub_blocks (store_id, tag, created_at desc);

create table if not exists public.hub_settings (
  store_id uuid primary key references public.stores(id) on delete cascade,
  brand_block text,
  config jsonb not null default '{}'::jsonb,  -- Auto-Run defaults, etc.
  updated_at timestamptz not null default now()
);
