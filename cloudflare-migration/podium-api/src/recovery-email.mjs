import { createTransport } from "nodemailer";

export const RESET_LINK_MINUTES = 30;

export function createRecoveryEmail(env, ctx, makeTransport = createTransport) {
  const {
    PODIUM_RECOVERY_ORIGIN: origin, PODIUM_RECOVERY_FROM: from, PODIUM_GMAIL_APP_PASSWORD: appPassword,
  } = env;
  if (!origin || !from || !appPassword || !ctx) return undefined;
  const app = new URL(origin);
  if (app.protocol !== "https:" || app.origin !== origin) return undefined;

  const transport = makeTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: from, pass: appPassword.replace(/\s/g, "") },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  async function deliver(to, kind, subject, text, content) {
    try {
      const result = await transport.sendMail({
        from: { name: "Podium", address: from }, to: { address: to, name: "" }, subject, text,
        html: `<div style="max-width:520px;margin:auto;padding:24px;font:16px/1.6 system-ui,sans-serif;color:#142031">
          <p style="font-size:26px;font-weight:750;color:#184881">podium.</p>
          <h1 style="font-size:24px">${subject}</h1>${content}</div>`,
      });
      console.info("podium_recovery_email", { kind, result: result.accepted.length ? "accepted" : "rejected" });
    } catch {
      console.warn("podium_recovery_email", { kind, result: "unavailable" });
    }
  }

  return {
    waitUntil: (task) => ctx.waitUntil(task),
    sendResetPassword({ user, token }) {
      const link = new URL("/auth/reset-password", app);
      // The fragment is available to the browser, but stays out of HTTP request URLs.
      link.hash = new URLSearchParams({ token }).toString();
      const url = link.href;
      const instructions = `This link expires in ${RESET_LINK_MINUTES} minutes and can be used once.`;
      const ignore = "If you didn’t request a password reset, you can ignore this email.";
      return deliver(user.email, "reset", "Reset your Podium password",
        `Reset your password: ${url}\n\n${instructions}\n\n${ignore}`,
        `<p>${instructions}</p><p><a href="${url}" style="background:#184881;color:#fff;display:inline-block;padding:12px 20px;border-radius:8px;text-decoration:none">Reset password</a></p>
        <p>If the button doesn’t work, copy this link into your browser:</p><p style="overflow-wrap:anywhere">${url}</p><p>${ignore}</p>`);
    },
    async onPasswordReset({ user }) {
      console.info("podium_password_reset", { result: "completed" });
      ctx.waitUntil(deliver(user.email, "changed", "Your Podium password was changed",
        "Your Podium password was changed and your previous sessions were signed out. If you didn’t make this change, reset your password again from the Podium sign-in page.",
        "<p>Your Podium password was changed and your previous sessions were signed out.</p><p>If you didn’t make this change, reset your password again from the Podium sign-in page.</p>"));
    },
  };
}
