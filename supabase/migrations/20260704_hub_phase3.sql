-- Alivio Content Generation Hub — Phase 3 (Video).
-- Video jobs carry an aspect ratio (9:16 / 1:1 / 16:9) and a script /
-- talking-points field. The module ('video') distinguishes them; image_url
-- holds the resulting video URL. Non-destructive.

alter table public.hub_generation_jobs
  add column if not exists aspect_ratio text,
  add column if not exists script text;
