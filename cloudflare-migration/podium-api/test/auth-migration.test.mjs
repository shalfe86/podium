import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { hash } from "bcryptjs";
import { createPodiumAuth, handlePodiumAuth } from "../src/auth.mjs";
import { reconcileAuth } from "../scripts/import-supabase-auth.mjs";

const migration = readFileSync(new URL("../../podium-live/migrations/0005_podium_auth.sql", import.meta.url), "utf8");
const baseURL = "https://podium.example";
const userId = "a5cd7111-b670-4680-b008-edff86189b71";
const fixturePassword = "fixture password, never used in production";

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE podium_schema_migrations (version TEXT PRIMARY KEY); CREATE TABLE profiles (id TEXT PRIMARY KEY)");
  db.exec(migration);
  db.prepare("INSERT INTO profiles (id) VALUES (?)").run(userId);
  const query = async (sql, params = []) => db.prepare(sql).all(...params);
  const batch = async (statements) => {
    db.exec("BEGIN");
    try {
      for (const { sql, params } of statements) db.prepare(sql).run(...params);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return { db, query, batch };
}

async function fixture() {
  return {
    id: userId,
    name: "Fixture User",
    email: "fixture@example.com",
    password: await hash(fixturePassword, 10),
    verified: true,
    unsupported: false,
    created_at: new Date("2026-10-01T12:00:00Z"),
    updated_at: new Date("2026-10-02T12:00:00Z"),
  };
}

test("imports bcrypt accounts with their original IDs and allows sign-in and sign-out", async () => {
  const target = database();
  const row = await fixture();
  const dryRun = await reconcileAuth([row], { ...target, apply: false });
  assert.equal(dryRun.matchingAccounts, 0);
  const report = await reconcileAuth([row], { ...target, apply: true });
  assert.equal(report.matchingAccounts, 1);
  assert.equal(report.unlinkedProfiles, 0);
  assert.deepEqual(await reconcileAuth([row], { ...target, apply: true }), report);

  const auth = createPodiumAuth(target.db, { baseURL, secret: "An isolated integration-test secret with sufficient length" });
  const authRequest = (path, options) => handlePodiumAuth(new Request(`${baseURL}/api/podium-auth/${path}`, options), auth);
  const headers = { "origin": baseURL, "content-type": "application/json", "cf-connecting-ip": "192.0.2.1" };
  const credentials = (password) => ({ method: "POST", headers, body: JSON.stringify({ email: row.email, password }) });
  const rejected = await authRequest("sign-in/email", credentials("wrong password"));
  assert.equal(rejected.status, 401);
  const login = await authRequest("sign-in/email", credentials(fixturePassword));
  assert.equal(login.status, 200, await login.clone().text());
  const result = await login.json();
  assert.equal(result.user.id, userId);
  assert.equal(result.token, undefined);
  const sessionCookie = login.headers.getSetCookie()[0];
  assert.match(sessionCookie, /HttpOnly/i);
  assert.match(sessionCookie, /Secure/i);
  const cookie = sessionCookie.split(";")[0];
  const session = await authRequest("get-session", { headers: { ...headers, cookie } });
  const current = await session.json();
  assert.equal(current.user.id, userId);
  assert.equal(current.session.token, undefined);
  assert.equal((await authRequest("sign-up/email", credentials(fixturePassword))).status, 404);
  assert.equal((await authRequest("sign-out", { method: "POST", headers: { ...headers, cookie }, body: "{}" })).status, 200);
  assert.equal(await (await authRequest("get-session", { headers: { ...headers, cookie } })).json(), null);
  target.db.close();
});

test("refuses unsupported accounts and conflicting destination credentials", async () => {
  const target = database();
  const row = await fixture();
  await assert.rejects(reconcileAuth([{ ...row, unsupported: true }], { ...target, apply: true }), /unsupported/);
  await reconcileAuth([row], { ...target, apply: true });
  const changed = await hash("a different fixture password", 10);
  await assert.rejects(reconcileAuth([{ ...row, password: changed }], { ...target, apply: true }), /differs/);
  assert.equal((await target.query("SELECT count(*) AS n FROM podium_auth_accounts"))[0].n, 1);
  target.db.close();
});
