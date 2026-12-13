import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecoveryEmail } from "../src/recovery-email.mjs";
import { recoveryProxyAuthorized } from "../src/recovery-proxy.mjs";

void test("recovery emails link to the configured application and handle SMTP failures", async () => {
  const env = {
    PODIUM_RECOVERY_ORIGIN: "https://podium.example",
    PODIUM_RECOVERY_FROM: "podium@example.com",
    PODIUM_GMAIL_APP_PASSWORD: "test only app password",
  };
  const delivery = [];
  const tasks = [];
  const ctx = { waitUntil: (task) => tasks.push(task) };
  const token = "w".repeat(24);
  const user = { email: "test@example.com" };
  const email = createRecoveryEmail(env, ctx, (options) => {
    assert.equal(options.secure, true);
    return { sendMail: async (message) => {
      delivery.push(message);
      if (delivery.length === 2) throw new Error("SMTP rejected");
      return { accepted: [user.email] };
    } };
  });
  assert.equal(createRecoveryEmail({ ...env, PODIUM_GMAIL_APP_PASSWORD: "" }, ctx), undefined);
  assert.equal(createRecoveryEmail({ ...env, PODIUM_RECOVERY_ORIGIN: "http://podium.example" }, ctx), undefined);
  await email.sendResetPassword({ user, token });
  assert.equal(delivery[0].to.address, user.email);
  assert.ok(delivery[0].html.includes(`https://podium.example/auth/reset-password#token=${token}`));
  assert.match(delivery[0].text, /30 minutes/);
  await email.onPasswordReset({ user });
  await Promise.all(tasks);
  assert.equal(delivery[1].subject, "Your Podium password was changed");
  assert.ok(!delivery[1].text.includes(token));
});

void test("recovery Worker routes require a trusted proxy secret and a valid IP address", () => {
  const secret = "secret for testing a trusted recovery proxy";
  function request(value, ip) {
    return new Request("https://worker.example/api/podium-auth/reset-password", {
      headers: { "x-podium-recovery-secret": value, "x-podium-client-ip": ip },
    });
  }
  assert.equal(recoveryProxyAuthorized(request(secret, "192.0.2.1"), secret), true);
  assert.equal(recoveryProxyAuthorized(request(secret, "2001:db8::1"), secret), true);
  assert.equal(recoveryProxyAuthorized(request("wrong secret", "192.0.2.1"), secret), false);
  assert.equal(recoveryProxyAuthorized(request(secret, "192.0.2.1, 192.0.2.2"), secret), false);
});
