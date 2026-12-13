import { isIP } from "node:net";
import { createHash, timingSafeEqual } from "node:crypto";

const recoveryRoutes = new Set([
  "/api/podium-auth/request-password-reset",
  "/api/podium-auth/reset-password",
]);

export function isRecoveryRoute(pathname) {
  return recoveryRoutes.has(pathname);
}

export function recoveryProxyAuthorized(request, secret) {
  const supplied = request.headers.get("x-podium-recovery-secret");
  const ip = request.headers.get("x-podium-client-ip");
  if (!secret || secret.length < 32 || !supplied || !ip || !isIP(ip)) return false;
  const digest = (value) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(secret));
}
