-- Alivio Content Generation Hub — QA grader verdict.
-- Stores the post-generation vision grader's verdict per image job so the
-- dashboard can surface which shots the screen keeps rejecting.
-- Shape: { "score": number, "pass": boolean, "problems": string[], "summary": string, "grader": "claude"|"gemini"|"none" }
-- Non-destructive; safe to run repeatedly.

alter table public.hub_generation_jobs
  add column if not exists qa jsonb;
