-- Submission audits retain all saved player IDs, including unrevealed and
-- previously replaced picks. No browser workflow consumes this private detail.
-- Keep the audit history and server/RPC writes intact; remove client access.
drop policy if exists league_read on public.scoring_audit;
revoke all privileges on table public.scoring_audit from public, anon, authenticated;
-- Table-level REVOKE does not remove separately granted column SELECT privileges.
revoke select (id, league_id, slate_id, actor_id, action, revision, detail, created_at)
  on table public.scoring_audit from public, anon, authenticated;
