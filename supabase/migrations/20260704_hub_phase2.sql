-- Alivio Content Generation Hub — Phase 2 (Lifestyle + UGC + Soul ID).
-- Lets a generation job carry a PeelKit template block alongside scene +
-- character. Non-destructive.

alter table public.hub_generation_jobs
  add column if not exists template_block_id uuid references public.hub_blocks(id) on delete set null;
