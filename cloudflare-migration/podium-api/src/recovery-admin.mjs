import { createHash, randomBytes } from "node:crypto";
import { RESET_LINK_MINUTES } from "./recovery-email.mjs";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const credentialUser = `u.emailVerified = 1 AND EXISTS (
  SELECT 1 FROM podium_auth_accounts a
  WHERE a.userId = u.id AND a.providerId = 'credential' AND a.password IS NOT NULL
)`;

export function canManagePasswordRecovery(user, env) {
  return Boolean(env.PODIUM_RECOVERY_ADMIN_ID && user?.emailVerified && user.id === env.PODIUM_RECOVERY_ADMIN_ID);
}

export async function recoveryAdmin(request, env, user) {
  const json = (body, status = 200) => Response.json(body, { status, headers });
  if (!user) return json({ error: "Sign in to Podium." }, 401);
  if (!canManagePasswordRecovery(user, env)) return json({ error: "Access denied." }, 403);
  if (request.method === "GET") {
    const { results } = await env.PODIUM_DB.prepare(`
      SELECT u.id, COALESCE(p.display_name, u.name) AS name, u.email
      FROM podium_auth_users u LEFT JOIN profiles p ON p.id = u.id
      WHERE ${credentialUser}
      ORDER BY name COLLATE NOCASE, u.email
    `).all();
    return json({ users: results });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (request.headers.get("origin") !== env.PODIUM_AUTH_URL) return json({ error: "Invalid origin." }, 403);

  const input = await request.json().catch(() => null);
  if (typeof input?.userId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.userId)) {
    return json({ error: "Select a Podium user." }, 400);
  }
  const origin = URL.parse(env.PODIUM_RECOVERY_ORIGIN);
  if (origin?.protocol !== "https:" || origin.origin !== env.PODIUM_RECOVERY_ORIGIN) {
    return json({ error: "Recovery is unavailable." }, 503);
  }
  const token = randomBytes(12).toString("hex");
  const identifier = `podium-reset:${createHash("sha256").update(`reset-password:${token}`).digest("hex")}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RESET_LINK_MINUTES * 60_000).toISOString();
  const result = await env.PODIUM_DB.prepare(`
    INSERT INTO podium_auth_verifications (id, identifier, value, expiresAt, createdAt, updatedAt)
    SELECT ?, ?, u.id, ?, ?, ? FROM podium_auth_users u
    WHERE u.id = ? AND ${credentialUser}
    RETURNING id
  `).bind(crypto.randomUUID(), identifier, expiresAt, now.toISOString(), now.toISOString(), input.userId).first();
  if (!result) return json({ error: "That user cannot reset a password." }, 404);
  console.info("podium_recovery_link_issued", { administrator: user.id, account: input.userId });

  const url = new URL("/auth/reset-password", origin);
  url.hash = new URLSearchParams({ token }).toString();
  return json({ url: url.href, expiresAt }, 201);
}
