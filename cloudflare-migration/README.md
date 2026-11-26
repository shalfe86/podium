# Podium Cloudflare pre-cutover implementation

This branch contains staging Cloudflare D1 migrations, Workers, tests, and the repeatable Supabase-to-D1 importer. The deployed frontend still uses Supabase Auth. The Podium Worker can use D1-backed Better Auth when its staging authentication settings are configured.

## Staging resources

- Podium D1: `podium-live` (`48fd5a49-3654-4034-aa15-114bb9050071`)
- Shared NFL D1: `nfl-data-live` (`e8f8f925-bdeb-47b3-9629-6bb719c32168`)
- Podium Worker: `podium-api-staging`
- NFL Worker: `nfl-data-api-staging`

The Workers are deployed to the staging names and retain their D1 bindings, service secrets, and observability. Production routes and environment variables have not been changed. Direct HTTP probes from this environment are blocked by the network policy, so runtime health endpoints still need an authorized browser or a staging client check.

## Podium D1 migration

Apply the ordered SQL files in `podium-live/migrations/`. Migration `0004_provider_payload_chunks.sql` adds lossless payload chunk storage for source rows too large for D1's maximum row size.

Run the importer from `podium-live/` with a read-only PostgreSQL connection and a Cloudflare API token scoped to the target D1 database:

```sh
SUPABASE_DB_URL=... \
CLOUDFLARE_ACCOUNT_ID=... \
CLOUDFLARE_API_TOKEN=... \
PODIUM_D1_DATABASE_ID=48fd5a49-3654-4034-aa15-114bb9050071 \
npm run migrate:copy
```

The importer uses a PostgreSQL repeatable-read, read-only snapshot, upserts existing IDs, records per-table checkpoints, compares source/target hashes, and checks foreign keys. It is safe to resume with `--resume=<run-id>`. `--prune` is a separate destructive path and is not part of normal migration or cutover.

On November 26, 2026, the source held 10,179 `provider_fetches` records and the D1 archive was empty. D1 also had 15 fewer lineups and 19 fewer weekly results than Supabase. Refresh all application tables from a new snapshot. Use a direct read-only PostgreSQL connection to transfer the raw ESPN/provider archive. Include the four Supabase Storage avatar objects in the final storage migration.

## Account migration

Apply `0005_podium_auth.sql` to the Podium D1 database before running the account importer. On a trusted runner, inject `SUPABASE_DB_URL`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, and `PODIUM_D1_DATABASE_ID` as secrets or deployment configuration. Use a TLS-verified PostgreSQL connection whose role can read the required Auth tables and profiles. A custom CA can be supplied through `SUPABASE_DB_CA_FILE`.

```sh
cd cloudflare-migration/podium-api
npm ci
node scripts/import-supabase-auth.mjs
node scripts/import-supabase-auth.mjs --apply
```

The first invocation checks the source and destination without writing. The second copies user UUIDs, emails, email verification status, and compatible bcrypt password hashes over secure database connections. It reconciles every credential and checks profile links. It refuses account conflicts, unsupported sign-in methods, and imports into a destination with sessions. Reports contain aggregate counts. Each user creates a new session by signing in again after cutover.

For staging sign-in, set the Worker variable `PODIUM_AUTH_URL` to the HTTPS origin that serves both the frontend and its same-origin auth paths, and set `PODIUM_AUTH_SECRET` as a Worker secret. The staging endpoints currently cover email/password sign-in, session checks, and sign-out. Before production, wire the frontend to those endpoints, complete sign-up and recovery with verified email delivery, and verify league access with imported UUIDs. Re-run the app-data and account reconciliation during the final write freeze.

## Local checks

```sh
cd podium-api && npm test
cd podium-live && npm test
```

Passing tests cover token failure behavior, UUID preservation, non-member denial, nine-slot lineup validation, the $50,000 salary cap, kickoff-slot preservation, payload chunk boundaries, and PostgreSQL-to-SQLite value normalization. These checks do not replace authenticated staging end-to-end tests.

## Cutover boundary

This branch is not a production switch. Do not point the deployed Podium frontend at these Workers, replace production environment variables, disable Supabase database features, or delete source data until the missing archive, full application adapters, scoring parity, staging end-to-end tests, final synchronization, and rollback replay are validated separately.
