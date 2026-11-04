-- The QA verdict was write-only.
--
-- `qa` (jsonb) has been written since the grader was added, and nothing ever
-- read it. A shot the grader scored 0/10 for a completely missing surface
-- texture was approved and pushed to a live store under a green "Approved"
-- badge, because approval and publishing never consulted it.
--
-- These two columns are what the approve and push paths can actually filter on.
-- They are derived from the same verdict, promoted out of the blob so they can
-- be indexed and queried.

alter table public.hub_generation_jobs
  add column if not exists qa_pass boolean,
  add column if not exists qa_score smallint;

comment on column public.hub_generation_jobs.qa_pass is
  'QA grader verdict: is this image deliverable? NULL = not yet graded. '
  'Approve-all and the push path refuse anything that is not true.';
comment on column public.hub_generation_jobs.qa_score is
  'QA grader score 0-10, promoted from qa->>score for querying.';

-- Approve/push scan by product and status, then filter on the verdict.
create index if not exists hub_generation_jobs_qa_pass_idx
  on public.hub_generation_jobs (product_id, status, qa_pass);

-- Backfill from the verdicts already stored, so existing rows are gated too.
update public.hub_generation_jobs
   set qa_pass  = (qa->>'pass')::boolean,
       qa_score = nullif(qa->>'score', '')::smallint
 where qa is not null
   and qa_pass is null;
