import { createHash, createHmac } from "node:crypto";
import { createAuthMiddleware } from "better-auth/api";
import { RESET_LINK_MINUTES } from "./recovery-email.mjs";
import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { compare } from "bcryptjs";

const legacyBcrypt = /^\$2[aby]\$10\$[./A-Za-z0-9]{53}$/;
const authMethods = new Map([
  ["/api/podium-auth/sign-in/email", "POST"],
  ["/api/podium-auth/sign-out", "POST"],
  ["/api/podium-auth/get-session", "GET"],
  ["/api/podium-auth/request-password-reset", "POST"],
  ["/api/podium-auth/reset-password", "POST"],
]);

export function isLegacyPasswordHash(hash) {
  return legacyBcrypt.test(hash);
}

export async function verifyMigratedPassword({ hash, password }) {
  if (isLegacyPasswordHash(hash)) return compare(password, hash);
  return verifyPassword({ hash, password });
}

export async function handlePodiumAuth(request, auth) {
  const route = new URL(request.url).pathname;
  const method = authMethods.get(route);
  if (method !== request.method) return new Response(null, { status: 404 });
  const response = await auth.handler(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  if (!response.ok || !headers.get("content-type")?.includes("application/json")) {
    return new Response(response.body, { status: response.status, headers });
  }
  const data = await response.json();
  if (data) {
    delete data.token;
    if (data.session) delete data.session.token;
  }
  headers.delete("content-length");
  return Response.json(data, { status: response.status, headers });
}

export function createPodiumAuth(database, {
  baseURL, secret, secureCookies = true, recovery, allowRecoveryEmail,
}) {
  return betterAuth({
    appName: "Podium",
    baseURL,
    basePath: "/api/podium-auth",
    secret,
    database,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      password: { hash: hashPassword, verify: verifyMigratedPassword },
      ...(recovery && {
        sendResetPassword: recovery.sendResetPassword,
        onPasswordReset: recovery.onPasswordReset,
        resetPasswordTokenExpiresIn: RESET_LINK_MINUTES * 60,
        revokeSessionsOnPasswordReset: true,
      }),
    },
    session: {
      modelName: "podium_auth_sessions",
      expiresIn: 60 * 60 * 24 * 7,
      cookieCache: { enabled: false },
    },
    advanced: {
      useSecureCookies: secureCookies,
      ipAddress: { ipAddressHeaders: [recovery ? "x-podium-client-ip" : "cf-connecting-ip"] },
      ...(recovery && { backgroundTasks: { handler: recovery.waitUntil } }),
      database: { generateId: "uuid" },
    },
    rateLimit: {
      modelName: "podium_auth_rate_limits",
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/reset-password": { window: 60, max: 10 },
      },
    },
    logger: { disabled: true },
    onAPIError: { onError: () => {} },
    user: { modelName: "podium_auth_users" },
    account: { modelName: "podium_auth_accounts" },
    verification: {
      modelName: "podium_auth_verifications",
      storeIdentifier: {
        default: "plain",
        overrides: {
          "reset-password:": {
            hash: async (id) => `podium-reset:${createHash("sha256").update(id).digest("hex")}`,
          },
        },
      },
    },
    ...(recovery && allowRecoveryEmail && {
      hooks: {
        before: createAuthMiddleware(async (ctx) => {
          if (ctx.path !== "/request-password-reset") return;
          const email = ctx.body.email.trim().toLowerCase();
          const key = `podium-recovery-email:${createHmac("sha256", secret).update(email).digest("hex")}`;
          if (!await allowRecoveryEmail(key)) {
            return ctx.json({
              status: true,
              message: "If this email exists in our system, check your email for the reset link",
            });
          }
        }),
      },
    }),
  });
}
