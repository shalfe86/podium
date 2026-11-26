import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { isLegacyPasswordHash } from "../src/auth.mjs";
import { d1Rows, runBatch } from "../../podium-live/scripts/migrate-supabase-to-d1.mjs";

const PROJECT = "wmcynfsnqypzpqcotcsj";
const SNAPSHOT_SQL = `
  SELECT u.id, lower(trim(u.email)) AS email, u.encrypted_password AS password,
         u.email_confirmed_at IS NOT NULL AS verified,
         coalesce(nullif(trim(p.display_name), ''), 'Player') AS name,
         u.created_at AS created_at, coalesce(u.updated_at, u.created_at) AS updated_at,
         (
           u.deleted_at IS NOT NULL OR coalesce(u.is_anonymous, false) OR coalesce(u.is_sso_user, false)
           OR coalesce(u.banned_until > now(), false) OR coalesce(u.email_change, '') <> ''
           OR coalesce(u.phone, '') <> '' OR u.role IS DISTINCT FROM 'authenticated'
           OR (SELECT count(*) FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email') <> 1
           OR EXISTS (SELECT FROM auth.identities i WHERE i.user_id = u.id AND i.provider <> 'email')
           OR EXISTS (SELECT FROM auth.mfa_factors f WHERE f.user_id = u.id AND f.status = 'verified')
         ) AS unsupported
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  ORDER BY u.id`;

export function validateSnapshot(rows) {
  if (!rows.length) throw new Error("The account snapshot is empty.");
  const emails = new Set();
  const ids = new Set();
  for (const row of rows) {
    if (row.unsupported !== false || !row.id || !row.email || !isLegacyPasswordHash(row.password) ||
        typeof row.verified !== "boolean" || !row.created_at || !row.updated_at ||
        emails.has(row.email) || ids.has(row.id)) {
      throw new Error("The account snapshot contains unsupported or duplicate account data.");
    }
    emails.add(row.email);
    ids.add(row.id);
  }
}

function importStatements(row) {
  const created = row.created_at.toISOString();
  const updated = row.updated_at.toISOString();
  return [
    {
      sql: `INSERT INTO podium_auth_users (id, name, email, emailVerified, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      params: [row.id, row.name, row.email, Number(row.verified), created, updated],
    },
    {
      sql: `INSERT INTO podium_auth_accounts (id, accountId, providerId, userId, password, createdAt, updatedAt)
            VALUES (?, ?, 'credential', ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      params: [row.id, row.id, row.id, row.password, created, updated],
    },
  ];
}

export async function reconcileAuth(rows, { query, batch, apply }) {
  validateSnapshot(rows);
  const [before] = await query(`SELECT (SELECT count(*) FROM podium_auth_users) AS users,
      (SELECT count(*) FROM podium_auth_accounts) AS credentials,
      (SELECT count(*) FROM podium_auth_sessions) AS sessions`);
  if (apply && before.sessions !== 0) throw new Error("The destination contains authentication sessions.");
  if (before.users > rows.length || before.credentials > rows.length) throw new Error("The destination contains additional authentication data.");
  const checkRow = async (row) => {
    const [check] = await query(`SELECT
        (SELECT count(*) FROM podium_auth_users WHERE id = ? OR email = ?)
          AS userCandidates,
        (SELECT count(*) FROM podium_auth_users WHERE id = ? AND email = ? AND emailVerified = ?) AS matchedUser,
        (SELECT count(*) FROM podium_auth_accounts WHERE id = ? OR userId = ? OR (providerId = 'credential' AND accountId = ?))
          AS credentialCandidates,
        (SELECT count(*) FROM podium_auth_accounts WHERE id = ? AND userId = ? AND providerId = 'credential' AND accountId = ? AND password = ?) AS matchedCredential`,
    [row.id, row.email, row.id, row.email, Number(row.verified), row.id, row.id, row.id, row.id, row.id, row.id, row.password]);
    if (check.userCandidates !== check.matchedUser || check.credentialCandidates !== check.matchedCredential) {
      throw new Error("The destination contains an account or credential that differs from the source.");
    }
    return check;
  };
  let matchedUsers = 0;
  let matchedCredentials = 0;
  let matchingAccounts = 0;
  for (const row of rows) {
    const checked = await checkRow(row);
    matchedUsers += checked.matchedUser;
    matchedCredentials += checked.matchedCredential;
    matchingAccounts += Number(checked.matchedUser === 1 && checked.matchedCredential === 1);
  }
  if (before.users !== matchedUsers || before.credentials !== matchedCredentials) {
    throw new Error("The destination contains accounts outside the source snapshot.");
  }
  if (apply && matchingAccounts !== rows.length) {
    await batch(rows.flatMap(importStatements));
    matchingAccounts = 0;
    for (const row of rows) {
      const checked = await checkRow(row);
      matchingAccounts += Number(checked.matchedUser === 1 && checked.matchedCredential === 1);
    }
  }
  const [after] = await query(`SELECT (SELECT count(*) FROM podium_auth_users) AS users,
      (SELECT count(*) FROM podium_auth_accounts where providerId = 'credential') AS credentials,
      (SELECT count(*) FROM podium_auth_accounts where providerId <> 'credential') AS otherCredentials,
      (SELECT count(*) FROM profiles p WHERE NOT EXISTS (SELECT 1 FROM podium_auth_users u WHERE u.id = p.id)) AS unlinkedProfiles`);
  if (apply && (matchingAccounts !== rows.length || after.users !== rows.length || after.credentials !== rows.length || after.otherCredentials || after.unlinkedProfiles)) {
    throw new Error("Destination account totals or profile links failed reconciliation.");
  }
  return { sourceAccounts: rows.length, verifiedEmails: rows.filter((row) => row.verified).length, matchingAccounts, applied: apply, ...after };
}

async function main() {
  const sourceUrl = new URL(process.env.SUPABASE_DB_URL);
  const user = decodeURIComponent(sourceUrl.username);
  const validSource = sourceUrl.hostname === `db.${PROJECT}.supabase.co` ||
    (sourceUrl.hostname.endsWith(".pooler.supabase.com") && user.endsWith(`.${PROJECT}`));
  if (!validSource || !["postgres:", "postgresql:"].includes(sourceUrl.protocol)) {
    throw new Error("The source connection must target the Podium Supabase project.");
  }
  // Supply TLS explicitly so URL parameters cannot disable certificate verification.
  const client = new Client({
    host: sourceUrl.hostname,
    port: Number(sourceUrl.port || 5432),
    database: decodeURIComponent(sourceUrl.pathname.slice(1)) || "postgres",
    user,
    password: decodeURIComponent(sourceUrl.password),
    ssl: {
      rejectUnauthorized: true,
      ...(process.env.SUPABASE_DB_CA_FILE ? { ca: await readFile(process.env.SUPABASE_DB_CA_FILE, "utf8") } : {}),
    },
    connectionTimeoutMillis: 15_000,
    application_name: "podium-auth-migration",
  });
  let phase = "database connection";
  try {
    await client.connect();
    phase = "read-only source snapshot";
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { rows } = await client.query(SNAPSHOT_SQL);
    await client.query("COMMIT");
    phase = "D1 account reconciliation";
    const result = await reconcileAuth(rows, {
      query: d1Rows,
      batch: runBatch,
      apply: process.argv.includes("--apply"),
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch {
    // Avoid emitting provider errors that could repeat query parameter values.
    throw new Error(`Account migration failed during ${phase}.`);
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // URL errors can include a connection string. Keep their details out of output.
    const message = error.name === "TypeError" ? "Invalid or missing database connection settings." : error.message;
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
