# Podium Cloudflare pre-cutover implementation

This branch contains staging-only Cloudflare D1 migrations, Workers, tests, and the repeatable Supabase-to-D1 importer. Supabase Auth remains the identity provider. The production Podium frontend and Supabase database remain unchanged.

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

At the latest recorded reconciliation, 32 of 33 hosted tables (64,462 rows) matched. `provider_fetches` remains outstanding: 3,399 records with large raw ESPN/provider payloads. The connected Supabase SQL interface does not provide a viable bulk transfer path for this archive; the importer needs a direct read-only PostgreSQL connection to finish it.

## Local checks

```sh
cd podium-api && npm test
cd podium-live && npm test
```

Passing tests cover token failure behavior, UUID preservation, non-member denial, nine-slot lineup validation, the $50,000 salary cap, kickoff-slot preservation, payload chunk boundaries, and PostgreSQL-to-SQLite value normalization. These checks do not replace authenticated staging end-to-end tests.

## Cutover boundary

This branch is not a production switch. Do not point the deployed Podium frontend at these Workers, replace production environment variables, disable Supabase database features, or delete source data until the missing archive, full application adapters, scoring parity, staging end-to-end tests, final synchronization, and rollback replay are validated separately.
