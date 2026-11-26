import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const PROJECT_ID = "wmcynfsnqypzpqcotcsj";
const REQUIRED_TARGET = "48fd5a49-3654-4034-aa15-114bb9050071";
const PAGE_SIZE = 200;
const MAX_BATCH_REQUEST_BYTES = 2_500_000;
const MAX_BATCH_STATEMENTS = 50;
const INLINE_PROVIDER_PAYLOAD_BYTES = 1_500_000;
const PROVIDER_PAYLOAD_CHUNK_BYTES = 400_000;
const TABLES = [
  "fantasy_scoring_rules", "nfl_teams", "profiles", "sports_providers", "leagues", "nfl_players",
  "nfl_schedule_games", "league_members", "league_invites", "slates", "games", "provider_teams",
  "provider_players", "provider_games", "provider_schedule_games", "weekly_player_salaries",
  "player_availability_snapshots", "player_projections", "historical_player_game_stats",
  "historical_team_game_stats", "team_game_stats", "slate_players", "lineups", "lineup_players",
  "weekly_point_distributions", "weekly_participants", "player_game_stats", "weekly_results",
  "score_adjustments", "scoring_audit", "live_events", "provider_fetches", "provider_sync_attempts",
];

const required = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
};
const qid = (name) => `"${String(name).replaceAll('"', '""')}"`;
const sqlText = (value) => `'${String(value).replaceAll("'", "''")}'`;
const literal = (value) => {
  if (value == null) return "NULL";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "bigint") return value.toString();
  return sqlText(value);
};
export const stable = (value) => Array.isArray(value)
  ? value.map(stable)
  : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]))
    : value;

export function splitUtf8Payload(value, maxBytes = PROVIDER_PAYLOAD_CHUNK_BYTES) {
  if (typeof value !== "string" || !Number.isInteger(maxBytes) || maxBytes < 4) throw new TypeError("invalid_payload_chunk_input");
  const chunks = [];
  let chunk = "";
  let bytes = 0;
  for (const character of value) {
    const size = Buffer.byteLength(character, "utf8");
    if (bytes + size > maxBytes && chunk) {
      chunks.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += character;
    bytes += size;
  }
  if (chunk || value === "") chunks.push(chunk);
  return chunks;
}

export function providerPayloadMetadata(value, { includeChunks = true } = {}) {
  if (value == null) return { storage: "inline", sha256: null, length: null, chunks: [] };
  const length = Buffer.byteLength(value, "utf8");
  const sha256 = createHash("sha256").update(value, "utf8").digest("hex");
  if (length <= INLINE_PROVIDER_PAYLOAD_BYTES) return { storage: "inline", sha256, length, chunks: [] };
  return { storage: "chunked", sha256, length, chunks: includeChunks ? splitUtf8Payload(value) : [] };
}

function providerSourceHashRow(row, columns) {
  const payload = targetValue(row.raw_payload, columns.find((column) => column.column_name === "raw_payload"));
  const metadata = providerPayloadMetadata(payload, { includeChunks: false });
  const withoutPayload = columns.filter((column) => column.column_name !== "raw_payload");
  return { ...normalizedRow(row, withoutPayload), raw_payload_storage: metadata.storage, raw_payload_sha256: metadata.sha256, raw_payload_length: metadata.length };
}

function providerTargetHashRow(row, columns) {
  const withoutPayload = columns.filter((column) => column.column_name !== "raw_payload");
  return { ...normalizedRow(row, withoutPayload), raw_payload_storage: row.raw_payload_storage, raw_payload_sha256: row.raw_payload_sha256, raw_payload_length: row.raw_payload_length == null ? null : Number(row.raw_payload_length) };
}

export function targetValue(value, column) {
  if (value == null) return null;
  if (["json", "jsonb"].includes(column.data_type)) {
    let parsed = value;
    if (typeof parsed === "string") {
      try { parsed = JSON.parse(parsed); } catch { return parsed; }
    }
    return JSON.stringify(stable(parsed));
  }
  if (Array.isArray(value) || (typeof value === "object" && !(value instanceof Date))) {
    return JSON.stringify(stable(value));
  }
  if (column.data_type === "boolean") return value ? 1 : 0;
  if (["smallint", "integer", "bigint", "numeric", "real", "double precision"].includes(column.data_type)) {
    const number = Number(value);
    return Number.isFinite(number) && Number.isSafeInteger(number) ? number : Number.isFinite(number) ? number : String(value);
  }
  return value instanceof Date ? value.toISOString() : String(value);
}

function normalizedRow(row, columns) {
  return Object.fromEntries(columns.map((column) => [column.column_name, targetValue(row[column.column_name], column)]));
}

function keyJson(row, keys, columnsByName) {
  return JSON.stringify(Object.fromEntries(keys.map((key) => [key, targetValue(row[key], columnsByName.get(key))])));
}

function hashRow(hash, row) {
  hash.update(`${JSON.stringify(stable(row))}\n`);
}

async function cloudflare(request) {
  const account = required("CLOUDFLARE_ACCOUNT_ID");
  const token = required("CLOUDFLARE_API_TOKEN");
  const database = required("PODIUM_D1_DATABASE_ID");
  if (database !== REQUIRED_TARGET) throw new Error("Refusing to write: PODIUM_D1_DATABASE_ID is not the authorized podium-live database.");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const payload = await response.json();
  if (!response.ok || payload.success === false || payload.errors?.length) {
    throw new Error(`Cloudflare D1 request failed (${response.status}): ${JSON.stringify(payload.errors || payload).slice(0, 1000)}`);
  }
  return payload.result || [];
}

export async function d1Rows(sql, params) {
  return (await cloudflare(params ? { sql, params } : { sql }))[0]?.results || [];
}

export async function runBatch(statements) {
  let batch = [];
  let byteSize = 0;
  const flush = async () => {
    if (!batch.length) return;
    await cloudflare({ batch });
    batch = [];
    byteSize = 0;
  };
  for (const statement of statements) {
    const query = typeof statement === "string" ? { sql: statement } : statement;
    const size = Buffer.byteLength(JSON.stringify(query), "utf8") + 1;
    if (size > MAX_BATCH_REQUEST_BYTES) throw new Error("A single D1 migration statement exceeds the safe request size.");
    if (batch.length >= MAX_BATCH_STATEMENTS || byteSize + size > MAX_BATCH_REQUEST_BYTES) await flush();
    batch.push(query);
    byteSize += size;
  }
  await flush();
}

async function saveCheckpoint(runId, table, lastKey, sourceRows, upsertedRows) {
  const values = [runId, table, lastKey, sourceRows, upsertedRows, new Date().toISOString()].map(literal).join(",");
  await cloudflare({ sql: `INSERT INTO podium_migration_checkpoints(run_id,table_name,last_key_json,source_rows,upserted_rows,updated_at) VALUES(${values}) ON CONFLICT(run_id,table_name) DO UPDATE SET last_key_json=excluded.last_key_json,source_rows=excluded.source_rows,upserted_rows=excluded.upserted_rows,updated_at=excluded.updated_at` });
}

async function countAndHashDestination(table, columns, keys) {
  const names = columns.map((column) => qid(column.column_name));
  const count = Number((await d1Rows(`SELECT count(*) AS n FROM ${qid(table)}`))[0]?.n || 0);
  const hash = createHash("sha256");
  const keySet = new Set();
  let offset = 0;
  while (offset < count) {
    const selectedNames = table === "provider_fetches" ? columns.filter((column) => column.column_name !== "raw_payload").map((column) => qid(column.column_name)) : names;
    const extra = table === "provider_fetches" ? ",raw_payload_storage,raw_payload_sha256,raw_payload_length" : "";
    const rows = await d1Rows(`SELECT ${selectedNames.join(",")}${extra} FROM ${qid(table)} ORDER BY ${keys.map(qid).join(",")} LIMIT ${PAGE_SIZE} OFFSET ${offset}`);
    if (!rows.length) break;
    for (const row of rows) {
      if (table === "provider_fetches" && row.raw_payload_storage === "chunked") {
        const pieces = [];
        let chunkOffset = 0;
        while (true) {
          const page = await d1Rows("SELECT payload_chunk FROM provider_fetch_payload_chunks WHERE provider_fetch_id=? ORDER BY chunk_index LIMIT 3 OFFSET ?", [row.id, chunkOffset]);
          if (!page.length) break;
          pieces.push(...page.map((part) => part.payload_chunk));
          chunkOffset += page.length;
        }
        const restored = pieces.join("");
        if (Buffer.byteLength(restored, "utf8") !== Number(row.raw_payload_length) || createHash("sha256").update(restored, "utf8").digest("hex") !== row.raw_payload_sha256) {
          throw new Error(`provider_fetches payload ${row.id} failed chunk hash or length verification.`);
        }
      }
      hashRow(hash, table === "provider_fetches" ? providerTargetHashRow(row, columns) : normalizedRow(row, columns));
      keySet.add(keyJson(row, keys, new Map(columns.map((column) => [column.column_name, column]))));
    }
    offset += rows.length;
  }
  return { count, hash: hash.digest("hex"), keySet };
}

async function main() {
  const target = required("PODIUM_D1_DATABASE_ID");
  if (target !== REQUIRED_TARGET) throw new Error("Refusing to write to an unexpected D1 database.");
  const { Client, types } = await import("pg");
  types.setTypeParser(1184, (value) => value);
  types.setTypeParser(1114, (value) => value);
  types.setTypeParser(1082, (value) => value);
  const source = new Client({ connectionString: required("SUPABASE_DB_URL"), application_name: "podium-d1-snapshot-migration" });
  await source.connect();
  const requestedRun = process.argv.find((argument) => argument.startsWith("--resume="))?.split("=")[1];
  const runId = requestedRun || randomUUID();
  const dryRun = process.argv.includes("--dry-run");
  const prune = process.argv.includes("--prune");
  if (prune && process.env.PODIUM_ALLOW_PRUNE !== "1") throw new Error("--prune requires PODIUM_ALLOW_PRUNE=1 after reviewing the target-only key report.");
  const report = { runId, sourceProjectId: PROJECT_ID, targetDatabaseId: target, dryRun, prune, snapshotAt: null, tables: {}, status: "running" };
  let transactionOpen = false;
  try {
    await source.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    transactionOpen = true;
    report.snapshotAt = (await source.query("SELECT transaction_timestamp()::text AS snapshot_at")).rows[0].snapshot_at;
    const [columnResult, keyResult] = await Promise.all([
      source.query("SELECT table_name,column_name,data_type,ordinal_position FROM information_schema.columns WHERE table_schema='public' AND table_name=ANY($1::text[]) ORDER BY table_name,ordinal_position", [TABLES]),
      source.query("SELECT tc.table_name,kcu.column_name,kcu.ordinal_position FROM information_schema.table_constraints tc JOIN information_schema.key_column_usage kcu ON kcu.constraint_name=tc.constraint_name AND kcu.constraint_schema=tc.constraint_schema AND kcu.table_name=tc.table_name WHERE tc.table_schema='public' AND tc.constraint_type='PRIMARY KEY' AND tc.table_name=ANY($1::text[]) ORDER BY tc.table_name,kcu.ordinal_position", [TABLES]),
    ]);
    const tableMeta = new Map();
    for (const column of columnResult.rows) {
      const meta = tableMeta.get(column.table_name) || { columns: [], keys: [] };
      meta.columns.push(column);
      tableMeta.set(column.table_name, meta);
    }
    for (const key of keyResult.rows) tableMeta.get(key.table_name)?.keys.push(key.column_name);
    const targetTables = new Set((await d1Rows("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'_cf_KV'")).map((row) => row.name));
    const absent = TABLES.filter((table) => !tableMeta.has(table) || !targetTables.has(table));
    if (absent.length) throw new Error(`Preflight missing hosted or target tables: ${absent.join(", ")}`);
    if (!dryRun) {
      const values = [runId, PROJECT_ID, report.snapshotAt, "running", new Date().toISOString(), "{}"].map(literal).join(",");
      await cloudflare({ sql: `INSERT INTO podium_migration_runs(run_id,source_project_id,source_snapshot_at,status,started_at,report_json) VALUES(${values}) ON CONFLICT(run_id) DO UPDATE SET source_snapshot_at=excluded.source_snapshot_at,status='running',finished_at=NULL,report_json='{}'` });
    }

    const sourceKeySets = new Map();
    const pruneSqlByTable = new Map();
    for (const table of TABLES) {
      const { columns, keys } = tableMeta.get(table);
      if (!keys.length) throw new Error(`Table ${table} has no primary key; deterministic reconciliation is unsafe.`);
      const columnsByName = new Map(columns.map((column) => [column.column_name, column]));
      const quotedNames = columns.map((column) => qid(column.column_name));
      const conflict = keys.map(qid).join(",");
      const updates = columns.filter((column) => !keys.includes(column.column_name)).map((column) => `${qid(column.column_name)}=excluded.${qid(column.column_name)}`);
      const upsert = (row) => `INSERT INTO ${qid(table)}(${quotedNames.join(",")}) VALUES(${columns.map((column) => literal(targetValue(row[column.column_name], column))).join(",")}) ON CONFLICT(${conflict}) DO ${updates.length ? `UPDATE SET ${updates.join(",")}` : "NOTHING"}`;
      const providerUpsert = (row) => {
        const rawColumn = columnsByName.get("raw_payload");
        const payload = targetValue(row.raw_payload, rawColumn);
        const metadata = providerPayloadMetadata(payload);
        const storedPayload = metadata.storage === "chunked" ? null : payload;
        const insertColumns = [...quotedNames, "raw_payload_storage", "raw_payload_sha256", "raw_payload_length"];
        const params = columns.map((column) => column.column_name === "raw_payload" ? storedPayload : targetValue(row[column.column_name], column));
        params.push(metadata.storage === "chunked" ? "pending" : "inline", metadata.sha256, metadata.length);
        const placeholders = params.map(() => "?").join(",");
        const assignments = [...updates, "raw_payload_storage=excluded.raw_payload_storage", "raw_payload_sha256=excluded.raw_payload_sha256", "raw_payload_length=excluded.raw_payload_length"];
        return { sql: `INSERT INTO provider_fetches(${insertColumns.join(",")}) VALUES(${placeholders}) ON CONFLICT(${conflict}) DO UPDATE SET ${assignments.join(",")}`, params, metadata, payload };
      };
      const sourceCount = Number((await source.query(`SELECT count(*)::bigint AS n FROM public.${qid(table)}`)).rows[0].n);
      const sourceHash = createHash("sha256");
      const sourceKeys = new Set();
      let cursor = null;
      let read = 0;
      let written = 0;
      while (true) {
        const params = [];
        let where = "";
        if (cursor) {
          where = `WHERE (${keys.map(qid).join(",")}) > (${keys.map((_, index) => `$${index + 1}`).join(",")})`;
          params.push(...cursor);
        }
        const pageSize = table === "provider_fetches" ? 50 : PAGE_SIZE;
        params.push(pageSize);
        const query = `SELECT * FROM public.${qid(table)} ${where} ORDER BY ${keys.map(qid).join(",")} LIMIT $${params.length}`;
        const page = (await source.query(query, params)).rows;
        if (!page.length) break;
        for (const row of page) {
          hashRow(sourceHash, table === "provider_fetches" ? providerSourceHashRow(row, columns) : normalizedRow(row, columns));
          sourceKeys.add(keyJson(row, keys, columnsByName));
        }
        read += page.length;
        cursor = keys.map((key) => page[page.length - 1][key]);
        if (!dryRun) {
          if (table === "provider_fetches") {
            const statements = [];
            for (const row of page) {
              const result = providerUpsert(row);
              statements.push({ sql: result.sql, params: result.params });
              statements.push({ sql: "DELETE FROM provider_fetch_payload_chunks WHERE provider_fetch_id=?", params: [row.id] });
              if (result.metadata.storage === "chunked") {
                result.metadata.chunks.forEach((payloadChunk, chunkIndex) => statements.push({
                  sql: "INSERT INTO provider_fetch_payload_chunks(provider_fetch_id,chunk_index,chunk_count,payload_chunk) VALUES(?,?,?,?)",
                  params: [row.id, chunkIndex, result.metadata.chunks.length, payloadChunk],
                }));
                statements.push({ sql: "UPDATE provider_fetches SET raw_payload_storage='chunked' WHERE id=? AND raw_payload_sha256=?", params: [row.id, result.metadata.sha256] });
              }
            }
            await runBatch(statements);
            written += page.length;
          } else {
            await runBatch(page.map(upsert));
            written += page.length;
          }
          await saveCheckpoint(runId, table, JSON.stringify(cursor), read, written);
        }
      }
      if (read !== sourceCount) throw new Error(`${table} count changed within the repeatable-read snapshot (${read}/${sourceCount}).`);

      const destinationBefore = await countAndHashDestination(table, columns, keys);
      const targetOnly = [...destinationBefore.keySet].filter((key) => !sourceKeys.has(key));
      if (prune && targetOnly.length && !dryRun) {
        const statements = targetOnly.map((keyJsonValue) => {
          const key = JSON.parse(keyJsonValue);
          return `DELETE FROM ${qid(table)} WHERE ${keys.map((name) => `${qid(name)}=${literal(key[name])}`).join(" AND ")}`;
        });
        pruneSqlByTable.set(table, statements);
      }
      sourceKeySets.set(table, sourceKeys);
      const sourceDigest = sourceHash.digest("hex");
      report.tables[table] = {
        sourceRows: read,
        upsertedRows: written,
        destinationRowsBeforePrune: destinationBefore.count,
        targetOnlyRows: targetOnly.length,
        sourceHash: sourceDigest,
        destinationHashBeforePrune: destinationBefore.hash,
      };
      if (!dryRun) await saveCheckpoint(runId, table, null, read, written);
    }

    if (prune && !dryRun) {
      for (const table of [...TABLES].reverse()) {
        const statements = pruneSqlByTable.get(table) || [];
        if (statements.length) await runBatch(statements);
      }
    }
    for (const table of TABLES) {
      const { columns, keys } = tableMeta.get(table);
      const destination = await countAndHashDestination(table, columns, keys);
      const expected = report.tables[table];
      expected.destinationRowsAfter = destination.count;
      expected.destinationHashAfter = destination.hash;
      expected.targetOnlyRowsAfter = [...destination.keySet].filter((key) => !sourceKeySets.get(table).has(key)).length;
      expected.hashMatches = expected.sourceRows === destination.count && expected.sourceHash === destination.hash;
    }
    const fk = await d1Rows("PRAGMA foreign_key_check");
    report.foreignKeyViolations = fk.length;
    const allTablesMatch = TABLES.every((table) => report.tables[table].hashMatches && report.tables[table].targetOnlyRowsAfter === 0);
    report.status = allTablesMatch && fk.length === 0 ? "validated" : "reconciliation_failed";
    if (!dryRun) {
      const compact = Object.fromEntries(Object.entries(report.tables).map(([table, value]) => [table, {
        sourceRows: value.sourceRows, destinationRowsAfter: value.destinationRowsAfter, hashMatches: value.hashMatches,
        targetOnlyRows: value.targetOnlyRowsAfter, sourceHash: value.sourceHash, destinationHash: value.destinationHashAfter,
      }]));
      await cloudflare({ sql: `UPDATE podium_migration_runs SET status=${literal(report.status)},finished_at=${literal(new Date().toISOString())},report_json=${literal(JSON.stringify({ foreignKeyViolations: fk.length, tables: compact }))} WHERE run_id=${literal(runId)}` });
    }
    if (report.status !== "validated") throw new Error("Row hash, row count, target-only row, or foreign-key reconciliation failed.");
    await source.query("COMMIT");
    transactionOpen = false;
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    if (transactionOpen) await source.query("ROLLBACK").catch(() => {});
    report.status = "failed";
    report.error = String(error?.message || error);
    if (!dryRun) {
      await cloudflare({ sql: `UPDATE podium_migration_runs SET status='failed',finished_at=${literal(new Date().toISOString())},report_json=${literal(JSON.stringify({ error: report.error, snapshotAt: report.snapshotAt }))} WHERE run_id=${literal(runId)}` }).catch(() => {});
    }
    process.stderr.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = 1;
  } finally {
    await source.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${String(error?.message || error)}\n`);
    process.exitCode = 1;
  });
}
