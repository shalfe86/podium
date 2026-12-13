# Podium password recovery release

## Production bindings

- Use the `podium-legends` Worker and its existing `PODIUM_DB` and `PODIUM_AUTH_SECRET` bindings. Leave the staging Worker unchanged. It shares the production D1 database.
- Set `PODIUM_RECOVERY_FROM` to the authorized Gmail address and `PODIUM_GMAIL_APP_PASSWORD` to its Google app password as a Worker secret. Gmail SMTP uses TLS on port 465. Google manages the DNS and authentication for gmail.com.
- Create one high-entropy `PODIUM_RECOVERY_PROXY_SECRET` and set it as a Worker secret and a sensitive Vercel environment variable for Production only. Keep Worker invocation logging and preview URLs disabled. The Worker sends links to `https://podium-snowy.vercel.app`. The Vercel proxy accepts recovery requests only on that origin.
- For previews use intercepted email in local tests and exercise the frontend on Vercel with recovery proxy calls disabled. A full preview requires its own D1 database and test SMTP credentials.

## Manual recovery

The reset page and redemption endpoint work before Gmail is configured. Issue a link after verifying the account and recipient. Generate a cryptographically random 24-character alphanumeric token. In `podium_auth_verifications`, store its identifier as `podium-reset:` followed by the SHA-256 hex digest of `reset-password:` plus the token. Store the auth user's UUID in `value` and ISO UTC timestamps with a 30-minute expiry. The insert trigger replaces any previous link. Share `https://podium-snowy.vercel.app/auth/reset-password#token=TOKEN` privately. Issuing the link leaves the user's password and sessions in place.

Set `NEXT_PUBLIC_PODIUM_RECOVERY_EMAIL_ENABLED=true` and redeploy Vercel after verifying the email sender.

## Admin view

Set the Worker's `PODIUM_RECOVERY_ADMIN_ID` variable to the verified administrator's Podium user UUID. The account can open Password recovery from More, select a user with a verified password account, and copy a link. The Worker checks the signed-in account before listing users or issuing a link. Creating a fresh link replaces any outstanding link for the selected account.

## Release and verification

1. Verify the baseline Worker and Vercel versions and record their IDs. Review the pending migration against the remote auth schema and record a D1 time-travel bookmark.
2. After preview checks pass, merge the release and apply only `podium-live/migrations/0007_password_recovery.sql` to the production D1 database. The migration adds an index and triggers. It does not update any existing accounts or credentials.
3. Deploy the Worker built with `podium-api/wrangler.legends.jsonc`, preserving the production bindings and crons. Confirm Vercel serves the merged commit with the new production-only setting.
4. Create a dedicated verified auth account for a mailbox under test. Verify delivery of both emails, the link's destination and lifetime, rejection of reused links, session revocation, and sign-in with the replacement password. Delete the dedicated test account after testing. Smoke-check normal sign-in and league access independently.

## Rollback

1. Restore the pre-release Vercel deployment and the pre-release Worker version. The versions at the start of this release were Vercel `dpl_GKg91khLCJ7R6R2cvy5eMZQLu4ur` and Worker `d1524a50-905e-47a8-93bd-370ec75abd47`. Recheck immediately before deploying.
2. The migration is additive. Leave the D1 schema and data in place during an application rollback. If the migration itself causes a problem, remove only its named triggers and index after disabling the endpoints. Preserve live data and all passwords users changed successfully.
3. Confirm that Podium sign-in, session checks, and league routes are healthy. Revert the merge in GitHub if the fix will stay rolled back.
