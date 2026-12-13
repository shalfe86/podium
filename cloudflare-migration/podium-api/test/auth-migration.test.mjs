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

void test("recovers a migrated account with one single-use link and preserves other accounts", async (t) => {
  const target = database();
  t.after(() => target.db.close());
  target.db.exec(readFileSync(new URL("../../podium-live/migrations/0007_password_recovery.sql", import.meta.url), "utf8"));
  const migrated = await fixture();
  const other = { ...migrated, id: crypto.randomUUID(), email: "unaffected@example.com" };
  await reconcileAuth([migrated, other], { ...target, apply: true });

  const mail = [];
  const background = [];
  const keys = new Set();
  const createAuth = () => createPodiumAuth(target.db, {
    baseURL,
    secret: "An isolated integration-test secret with sufficient length",
    recovery: {
      sendResetPassword: async ({ token }) => { mail.push({ token }); },
      onPasswordReset: async ({ user }) => { mail.push({ changed: user.id }); },
      waitUntil: (promise) => background.push(promise),
    },
    allowRecoveryEmail: async (key) => {
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    },
  });
  const authRequest = (path, body, { cookie, ip = "192.0.2.1" } = {}) => {
    const headers = { origin: baseURL, "content-type": "application/json", "x-podium-client-ip": ip };
    if (cookie) headers.cookie = cookie;
    return handlePodiumAuth(new Request(`${baseURL}/api/podium-auth/${path}`, {
      headers, ...(body && { method: "POST", body: JSON.stringify(body) }),
    }), createAuth());
  };
  const signIn = (email, password) => authRequest("sign-in/email", { email, password });
  const cookieOf = (response) => response.headers.getSetCookie()[0].split(";")[0];
  const requestLink = async (email) => {
    const response = await authRequest("request-password-reset", { email });
    assert.equal(response.status, 200, await response.clone().text());
    await Promise.all(background);
    return response.json();
  };
  const newPassword = "fixture-only replacement password";
  const reset = (token, password = newPassword) => authRequest("reset-password", { token, newPassword: password });

  const migratedCookie = cookieOf(await signIn(migrated.email, fixturePassword));
  const otherCookie = cookieOf(await signIn(other.email, fixturePassword));
  assert.deepEqual(await requestLink("unknown@example.com"), await requestLink(migrated.email));
  const firstToken = mail[0].token;
  assert.match(firstToken, /^[A-Za-z0-9]{24}$/);
  const verification = target.db.prepare("SELECT * FROM podium_auth_verifications").get();
  assert.ok(!verification.identifier.includes(firstToken));
  const remaining = new Date(verification.expiresAt).getTime() - Date.now();
  assert.ok(remaining <= 30 * 60_000 && remaining > 29 * 60_000);
  assert.equal((await authRequest("request-password-reset", {
    email: migrated.email, redirectTo: "https://external.example/reset",
  }, { ip: "192.0.2.5" })).status, 403);
  assert.equal((await authRequest(`reset-password/${firstToken}`)).status, 404);
  await requestLink(migrated.email.toUpperCase());
  assert.equal(mail.length, 1, "the email cooldown also applies after case normalization");

  keys.clear();
  await requestLink(migrated.email);
  const expired = mail[1].token;
  assert.equal((await reset(firstToken)).status, 400);
  target.db.prepare("UPDATE podium_auth_verifications SET expiresAt = ?").run(new Date(0).toISOString());
  assert.equal((await reset(expired)).status, 400);

  keys.clear();
  await requestLink(migrated.email);
  const valid = mail[2].token;
  assert.equal((await reset("A".repeat(24))).status, 400);
  assert.equal((await reset(valid, "short")).status, 400);
  const attempts = await Promise.all([reset(valid), reset(valid)]);
  assert.deepEqual(attempts.map((response) => response.status).sort((a, b) => a - b), [200, 400]);
  assert.equal((await reset(valid)).status, 400);
  assert.deepEqual(mail[3], { changed: migrated.id });
  assert.equal((await signIn(migrated.email, fixturePassword)).status, 401);
  assert.equal((await signIn(migrated.email, newPassword)).status, 200);
  assert.equal(await (await authRequest("get-session", null, { cookie: migratedCookie })).json(), null);
  assert.equal((await (await authRequest("get-session", null, { cookie: otherCookie })).json()).user.id, other.id);
  const stored = target.db.prepare("SELECT password FROM podium_auth_accounts WHERE userId = ?");
  assert.equal(stored.get(other.id).password, migrated.password);
  assert.notEqual(stored.get(migrated.id).password, newPassword);

  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await authRequest("request-password-reset", { email: "unknown@example.com" }, { ip: "192.0.2.12" })).status, 200);
  }
  assert.equal((await authRequest("request-password-reset", { email: "unknown@example.com" }, { ip: "192.0.2.12" })).status, 429);
});

void test("redeems a manually issued link without initializing any email sender", async (t) => {
  const target = database();
  t.after(() => target.db.close());
  target.db.exec(readFileSync(new URL("../../podium-live/migrations/0007_password_recovery.sql", import.meta.url), "utf8"));
  await reconcileAuth([await fixture()], { ...target, apply: true });
  const token = "Q".repeat(24);
  const bytes = new TextEncoder().encode(`reset-password:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const identifier = `podium-reset:${Buffer.from(digest).toString("hex")}`;
  const now = new Date().toISOString();
  const expires = new Date(Date.now() + 30 * 60_000).toISOString();
  target.db.prepare("INSERT INTO podium_auth_verifications VALUES (?, ?, ?, ?, ?, ?)")
    .run(crypto.randomUUID(), identifier, userId, expires, now, now);
  const auth = createPodiumAuth(target.db, {
    baseURL,
    secret: "An isolated integration-test secret with sufficient length",
    recovery: {},
  });
  const reset = () => handlePodiumAuth(new Request(`${baseURL}/api/podium-auth/reset-password`, {
    method: "POST",
    headers: { origin: baseURL, "content-type": "application/json", "x-podium-client-ip": "192.0.2.8" },
    body: JSON.stringify({ token, newPassword: "replacement for the fixture only" }),
  }), auth);
  const response = await reset();
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await reset()).status, 400);
});
