# Podium V2 release gate — Phase 3C-1

Audited on October 9, 2026. Branch: `podium-v2`.
Verified starting/current feature SHA: `0d97ff8464dceacf9d8cc3ac3347a78c1e1c17c1`
(`Optimize V2 performance`). The release-gate commit containing this document
adds the audit-access fix described below; obtain its immutable SHA with
`git log -1 --format=%H -- docs/v2-release-readiness.md`.
`main` and `origin/main` were `0682b6f035543c286b69ce16882deae1975605fe`.
No reset, rebase, merge, main push, production data mutation, or remote migration
was performed. All 5,286 pre-existing untracked files were protected.

**Original Phase 3C-1 recommendation: NOT READY TO MERGE — BLOCKERS REMAIN.**

## Controlled private-test release authorization — October 9, 2026

The user subsequently authorized merging V2 and deploying production for the
current trusted friends-only test group, explicitly accepting the remaining
hosted privacy/RLS verification risk. This supersedes the original merge hold
for that limited testing period; it does not change any UNVERIFIED result below
or represent Podium as fully production-hardened.

The scoring-audit hardening migration exists in the repository and has **not
been applied remotely**. Hosted authenticated RLS/grant/RPC and Storage
verification remains outstanding. Deploy and verify the hardening under
separate authorization before broader/public access.

Before touching main, rollback branch `origin/pre-v2-main-2026-10-09` was created,
pushed and remotely verified at the exact former main commit
`0682b6f035543c286b69ce16882deae1975605fe`; remote main was verified at that same
commit. Keep both the rollback branch and `podium-v2`. If rollback is needed,
report the problem first and prefer reverting the V2 merge to preserve history;
never reset/force-push main without separate authorization. Deployment and smoke
test results must be reported independently of this risk acceptance.

`PASS` means the stated boundary was exercised; `FAIL` means a defect was
reproduced; `UNVERIFIED` means required evidence is unavailable. Local tests,
anonymous hosted probes, and public ESPN observations do not establish
authenticated hosted privacy or deployment parity.

## Release-gate status

| Gate | Status | Evidence and limit |
| --- | --- | --- |
| Correct branch and latest feature work preserved | PASS | Expected performance SHA; clean tracked tree before edits; navigation/ticker/performance commits retained. |
| Preview reachability / unsigned auth page | PASS | V2 alias `/auth` returns 200; real browser inspection at 390, 430 and 1280px. No Vercel protection interstitial encountered. |
| Authenticated Preview verification | UNVERIFIED | Existing Preview session is signed out. No password/session was supplied or created. |
| Preview deployment SHA / environment parity | UNVERIFIED | Vercel project/deployment connector returns 403 for the Podium team; Vercel CLI is not available. No protection settings changed. Public asset inspection did not establish the deployed Supabase host or commit. |
| Hosted policies, grants, RPCs and migrations | UNVERIFIED | Supabase connector lists an unrelated project; metadata and read-only SQL for the configured Podium project are permission-denied. CLI has no access token. |
| Limited anonymous hosted Data API reads | PASS | Using the configured publishable key, capped reads returned zero visible rows for `scoring_audit`, `lineup_players`, `league_members`, and `profiles`. This is neither a member-context test nor proof of underlying grants. |
| Submission-audit boundary before fix | FAIL | Fresh SQL and ordered migrations each let a member read one pre-reveal submission audit containing complete `player_ids`. |
| Submission-audit boundary after local fix | PASS | Required PGlite denial assertions and effective table/column/RPC/view checks pass on fresh SQL and ordered migrations. Server audit persistence remains intact. |
| Submission-audit hosted exposure / fix deployment | UNVERIFIED | The new migration has NOT been applied remotely. Actual normal authenticated-client access remains unknown. |
| Opponent lineup redaction and entry composition | PASS locally / UNVERIFIED hosted | Fail-closed per-player reveal, canonical slot redaction, comparison and hidden-slot non-actionability pass. No hosted owner/opponent/nonmember sessions available. |
| Game Day resource lifecycle | PASS locally / UNVERIFIED hosted | Actual hook bodies tested with deferred requests and timers: debounce, polling, visibility/online, reconnect, stale acceptance, cleanup and retention. Hosted Realtime delivery not observed. |
| Ticker lifecycle and historical isolation | PASS locally / UNVERIFIED hosted live | Accepted-change emphasis, first-load suppression, reduced motion, scope resets, final visibility and active-slate ownership pass. No new lifecycle/I/O. |
| Game View resource and normalization | PASS locally | Older archive rejection, final non-reopening, accepted-state retention, corrections and halftime/final suppression pass. |
| Actual public final NFL data | PASS | Existing ESPN source/normalizer read TB @ DAL, final 24–16, period 4, clock 0:00; active situation/current drive null. |
| Actual live possession/current drive | UNVERIFIED | Public ESPN scoreboard for 2026-10-09 returned no games. Final-data evidence does not prove live situation accuracy. |
| Unsigned Preview API rejection | PASS | League, contest, Game View and player-profile APIs return 401 with `Sign in to continue`. |
| Authenticated authorized / unauthorized Preview routes | UNVERIFIED | Local guards pass; actual hosted member/nonmember sessions unavailable. |
| Avatar/Storage owner isolation | PASS locally / UNVERIFIED hosted | Private bucket, UUID folder, MIME/3 MiB checks, cross-folder writes/listing and profile update guards tested locally. Hosted policies and signed-photo requests not exercised. |
| Authenticated Preview visual regression pass | UNVERIFIED | Only signed-out auth and route rejection states inspected; no league destinations claimed verified. |
| Authenticated production-build performance | UNVERIFIED | No authenticated warm-flow samples; previous local measurements remain the evidence in `v2-performance.md`. |
| Fixture/demo/debug exposure review | PASS for inspected code | V2 production imports/routes/navigation examined; no temporary performance fixture, demo login link, credential logging or release-critical TODO found. Compatibility aliases intentionally retained. |
| Focused validation | PASS | 491 tests, zero failures/skips/TODOs; 259 repository-owned TypeScript roots, zero diagnostics; changed-test lint and diff checks pass. |

## Confirmed audit defect and narrow fix

`scoring_audit.detail` persists complete saved submission `player_ids`, including
previously replaced picks. The old authenticated SELECT grant and league-member
`league_read` policy bypassed individual-player reveal restrictions. The two
security TODO tests executed and reproduced this defect; they never counted as
passing coverage. No inspected application reader requires arbitrary audit JSON.
Commissioner adjustment and scoring/submission jobs write audits through
server-only RPCs/direct service-role operations.

New migration: `supabase/migrations/20261009194159_scoring_audit_server_only.sql`.

- Removes the audit member-read policy.
- Revokes PUBLIC, anon and authenticated table privileges, including separate
  column SELECT grants that a table-level revoke alone would leave behind.
- Preserves rows, revisions, service-role grants, RPC definitions, audit writes,
  scoring, submission and finalization behavior.
- Updates fresh `schema.sql` to match the ordered migration chain.

Tests cover owners/commissioners, opponents, outsiders and anonymous clients;
older saved submissions; partial reveal; inherited PUBLIC column access;
idempotent reapplication; no readable audit view or client-callable audit RPC;
and service-role submission/settings/finalization/adjustment persistence.

**Remote application: NO.** A separately authorized deployment and subsequent
hosted effective-grant/RLS verification are required before main replacement.
This document does not authorize applying a migration.

## Hosted access and privacy evidence

Preview: `https://podium-git-podium-v2-shalfe86s-projects.vercel.app`.
Repository configuration references `wmcynfsnqypzpqcotcsj.supabase.co`; actual
Preview environment equality could not be established through the inaccessible
deployment metadata. Supabase `get_project` and read-only `execute_sql` returned
permission denial for that project. The CLI reported no access token. Vercel
project/deployment reads returned 403 for `shalfe86s-projects`.

Anonymous Data API tests used the configured public key only and logged status
and capped visible-row counts, never record contents or credentials. The four
tested private tables returned 200 with zero visible rows. A successful empty
anonymous read does not prove authenticated grants, audit denial, membership
isolation, bucket privacy, or policy parity. No normal member JWT was available.

The local server chain remains membership verification → privileged read →
fail-closed redaction → canonical live state. Unknown reveal state stays hidden;
hidden slots expose neither player identity nor a Game View action. Public NFL
score/event maps do not attach hidden slots to players. Finished Weeks uses the
same authorized/redacted comparison contract. Game View is authenticated,
league-neutral NFL information with no lineup ownership or audit payload.

Before closing this gate, use existing approved owner, opponent and nonmember
accounts to exercise direct Data API, RPC, league/contest APIs and Storage—not
only rendered UI. Test mixed kickoff times and incomplete/unknown player
metadata. Verify own records are readable while other-league private records,
unrevealed picks, audit detail and arbitrary private object listing are denied.
Do not create or modify real contest entries as part of verification.

### Read-only hosted catalog checklist

These queries disclose definitions/permissions, not audit payloads. Execute only
with an authorized read-only administrative connection. Compare against the new
migration and fresh-schema tests; inspect inherited/custom-role grants too.

```sql
select r.rolname,
  has_table_privilege(r.oid,'public.scoring_audit','SELECT') table_read,
  has_any_column_privilege(r.oid,'public.scoring_audit','SELECT') column_read,
  has_table_privilege(r.oid,'public.scoring_audit','INSERT') audit_insert
from pg_roles r
where r.rolname in ('anon','authenticated','service_role');

select schemaname,tablename,policyname,roles,cmd,qual,with_check
from pg_policies
where (schemaname='public' and tablename in
  ('scoring_audit','lineup_players','lineups','league_members','profiles'))
  or (schemaname='storage' and tablename='objects');

select p.oid::regprocedure signature,p.prosecdef,p.proconfig,
  has_function_privilege('anon',p.oid,'EXECUTE') anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') client_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.prosrc ilike '%scoring_audit%';

select schemaname,viewname from pg_views
where definition ilike '%scoring_audit%';

select member.rolname member,role.rolname granted_role
from pg_auth_members a
join pg_roles member on member.oid=a.member
join pg_roles role on role.oid=a.roleid
where member.rolname in ('anon','authenticated');

select version,name from supabase_migrations.schema_migrations order by version;
select id,public,file_size_limit,allowed_mime_types
from storage.buckets where id='avatars';
```

After hardening, audit table/column SELECT must be false for ordinary client
roles; service-role read/write must remain available. No audit-view or callable
RPC should create an alternate client-read path. Catalog checks complement,
and do not replace, real user-context Data API/RPC tests.

## Freshness, errors and NFL observations

The deterministic harnesses exercise production controller/hook bodies with
controlled timers and deferred responses. Contest ownership retains one scoped
subscription, 250 ms Realtime debounce and 60-second fallback polling. Visibility,
online and reconnect reconcile; abort/generation/viewer/scope guards reject late
responses. Accepted data remains visible through ordinary refresh and failures.
No scoring, cadence or transport change was needed.

Ticker derives from accepted current-slate games. Normal active-slate rendering
adds zero requests; historical selection retains the existing compact active
game resource rather than taking over its scope. Initial scores do not animate;
accepted corrections emphasize once, expire, and respect reduced motion. It
has no independent clock polling or subscription.

Game View retains accepted game state during refresh/failed refresh, rejects
older archive observations and final→live transitions, and suppresses stale
active situation at halftime/final. Stable play IDs merge corrections rather
than append duplicates. Internal return paths and revealed-player entries pass;
hidden slots cannot expose player/game route parameters.

At `2026-10-09T19:43:05.342Z`, the existing public ESPN source and normalizer
observed event `401872980`, TB @ DAL: final 24–16, period 4, clock 0:00,
21 drives, 25 recent plays, two team and 22 player box rows. Situation and current
drive were null. No database/provider job ran. Today's public scoreboard had no
games; hosted current/live possession and Realtime remain UNVERIFIED.

Existing tests cover no active slate, no finalized weeks, missing viewer result,
empty/partial lineup, initials fallback, missing profile metrics/history,
unavailable situation/provider errors, retained contest errors and reconnect
warnings. These are local evidence; real authenticated Preview sparse/error
states were not available.

## Preview and performance observations

Actually inspected: signed-out `/auth` at 390×844, 430×932 and 1280×900; direct
unsigned league URL displays a generic shell plus `Sign in to continue` without
league data; direct unsigned Game View redirects to `/auth`.

Read-only unsigned API samples:

| Request | Status | Raw response | One observed duration |
| --- | --- | --- | --- |
| `/auth` | 200 | 11,179 bytes | 1,049.0 ms |
| `/api/league` | 401 | 31 bytes | 1,112.7 ms |
| `/api/contest?part=live` | 401 | 31 bytes | 247.4 ms |
| `/api/games/[id]` | 401 | 31 bytes | 212.0 ms |
| `/api/player-profile` | 401 | 31 bytes | 177.3 ms |

These single unsigned samples include client/network/platform overhead and are
not authenticated warm-flow performance measurements. Authenticated initial
load, Overview→Lineup/Game Day, profile reopen, Finished Week revisit and Game
View open remain UNVERIFIED. No hosted request/query counts or latency wins are
claimed. [v2-performance.md](v2-performance.md) retains its local baseline and
explicit production-measurement limits.

## Findings and required closure

| Severity | Finding | Required action |
| --- | --- | --- |
| BLOCKER | Confirmed repository audit exposure fixed locally, but hosted authenticated exposure and deployment remain unknown. | Authorize/deploy the narrow migration separately; verify hosted effective grants, RLS, RPCs/views and user-context denial without exposing payloads. |
| BLOCKER | Authenticated Preview regression and hosted privacy gates lack evidence. | Provide an authenticated Preview session and project access; exercise authorized/nonmember contexts, comparison before/after reveal, Storage, and deployment-SHA parity. |
| HIGH | Actual hosted Realtime/reconnect and true live Game View situation not observed. | Observe a real live slate/game safely; compare possession/drive to structured provider response and exercise reconnect/visibility retention. |
| HIGH | Authenticated production-build performance spot checks unavailable. | Measure the required warm flows and failed/duplicate requests against the local performance document; do not infer production latency from local fixtures. |
| MEDIUM | Known standings-period inconsistencies and unmeasured query/bundle/provider latency remain debt. | Preserve current semantics; address separately with product decisions/measurement. No new regression demonstrated. |
| LOW | Old avatar objects lack cleanup; a long-open tab may need refresh after one-hour signed-photo expiry. | Follow-up maintenance; no hosted bucket/policy claim made here. |

## Validation and scope

491 focused tests passed with zero failures, skips or TODOs. Coverage includes
fresh/ordered-migration PGlite policies and service writes; contest composition,
privacy/context/lifecycle; navigation/history/account/auth/avatar; Game Day,
deltas/ticker; Game View/provider/field/entry; and existing lineup/select/profile
presentation and behavior. TypeScript passed across 259 repository-owned roots
excluding pre-existing untracked scratch artifacts. Changed-test lint and
`git diff --check` passed. No CSS/client UI was changed. No local production build
or authenticated hosted performance build was measured in this audit.

Changes are confined to the audit access migration, fresh schema, required
database security tests and documentation. Business/data semantics, stored
results, scoring, salaries, lineup rules, reveal timing, participant capture,
Realtime/polling, routes, provider ingestion and completed V2 presentation remain
unchanged. Nothing was applied remotely; main remains untouched.
