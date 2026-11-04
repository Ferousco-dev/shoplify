-- Close the public read/write hole on the Hub tables.
--
-- NEXT_PUBLIC_SUPABASE_ANON_KEY ships inside the browser bundle, so it is
-- effectively public. These four tables were created without row-level
-- security, which left them reachable by anyone holding that key: verified that
-- hub_generation_jobs was readable AND writable (PATCH returned 204) straight
-- from the anon key.
--
-- products / stores / store_integrations / product_assets already had RLS on,
-- which is why the Airtable PAT and Drive refresh token were never exposed.
--
-- No policies are added deliberately. RLS with zero policies denies everything
-- to anon and authenticated roles, which is exactly what we want: the app never
-- queries Supabase from the browser (verified — no client-side supabase usage
-- anywhere in src/), and the server uses the service-role key, which bypasses
-- RLS entirely. So this closes the hole without changing app behaviour.
--
-- Non-destructive; safe to run repeatedly.

alter table public.hub_generation_jobs enable row level security;
alter table public.hub_blocks          enable row level security;
alter table public.hub_settings        enable row level security;
alter table public.hub_import_rows     enable row level security;
alter table public.hub_import_batches  enable row level security;
