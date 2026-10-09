# Profile photo hotfix — October 9, 2026

Starting production/main: `8099af6fc1b7210d1f13645d4863b6dfdd030b5c`.
The V2 merge was verified before editing. This hotfix touches only avatar/profile
upload, read, replacement and display behavior.

## Confirmed hosted failure

Vercel's Production/Preview `NEXT_PUBLIC_SUPABASE_URL` was read through the
dashboard and matched the repository's configured Podium project,
`wmcynfsnqypzpqcotcsj`. Using the existing server-only credential, a read-only
Storage bucket lookup confirmed:

- `avatars` exists and is private.
- JPEG, PNG and WebP are allowed.
- The hosted size cap was **2,097,152 bytes**, although the UI/helper and current
  repository setup permit **3,145,728 bytes**.

Thus otherwise valid photos between 2 and 3 MiB were accepted locally and
rejected at the Storage upload step. This is a confirmed configuration defect,
not proof that every reported smaller-file failure had the same cause.

Only `avatars.file_size_limit` was changed through Supabase's Storage API to
3,145,728 bytes. Read-back verified the limit, private flag and unchanged MIME
allowlist. No profiles, contest data, policies or SQL migration history were
changed by this configuration repair. No scoring-audit migration was applied.
The existing `20261008234434_avatar_upload_limit.sql` already specifies the
intended cap; no new migration/schema change is necessary.

## Canonical flow

Select → check MIME, signature and 3 MiB size → authenticated upload/upsert to
`<auth-user-id>/avatar.png`, `.jpg` or `.webp` → update only the authenticated
user's allowed profile columns → sign the canonical path for one hour → display.

`profiles.avatar_url` stores the **object path**, despite its legacy column name.
It never stores a signed URL, token or cache nonce. Upsert needs the existing
own-folder SELECT/INSERT/UPDATE policies. Each supported format has a bounded
deterministic key, so future replacements cannot create unlimited objects.
Old random-key avatars remain readable and are left untouched.

Fresh signed reads append a display-only `cacheNonce` and uploads use zero
browser cache TTL. This follows the documented cache-bypass pattern for private
signed assets: https://supabase.com/docs/guides/storage/cdn/smart-cdn.
Returning from Profile mounts the league resource again, reads the saved profile
path, and signs it for the account control; no full browser reload is required.
No new member-photo visibility or private-bucket access is introduced.

## Failure behavior

- Invalid selections clear any previously pending file.
- Upload failure does not update the profile or report success.
- Profile write failure does not report success or sign the uploaded photo.
- Signed-read failure after a committed save reports “Profile saved, but…”;
  loaded account details remain usable even when the saved image cannot load.
- A failed image download falls back to initials; Profile exposes a read error.
- Developer warnings identify only the stage and safe error code/status, never
  raw provider details, signed URLs, credentials or user paths.

Replacing an already referenced deterministic object happens before the profile
write. If that later write fails, the uploaded bytes may already have changed;
the UI reports the failed profile save and keeps the selection available. Legacy
random-key objects are not deleted in this hotfix.

## Verification limits

Focused helper/UI and local PGlite tests exercise supported files, size/MIME
rejection, save acknowledgements, canonical paths, signed-read failures, fresh
replacement URLs, initials fallback and own-folder versus cross-user access.
Hosted bucket metadata and the corrected cap were verified directly.
Final focused validation: **52 tests passed**, zero failures/skips/TODOs;
**259 repository-owned TypeScript roots**, zero diagnostics; focused lint and
diff whitespace checks passed. All 5,286 pre-existing untracked files were
verified unchanged.

An authenticated production session was unavailable during implementation.
Actual user-context hosted SELECT/INSERT/UPDATE policies, profile write grants,
upload → saved reference → signed download → reload → second-photo replacement
remain **UNVERIFIED**. No real user's profile was modified for testing. If a
small valid photo still fails, capture the displayed stage/code and verify the
existing own-folder Storage policies and own-profile UPDATE grants on the
intended project; do not broaden bucket access or apply unrelated migrations.
