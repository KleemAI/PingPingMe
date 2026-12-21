# Customer authentication release

## Upgrade an existing database

1. Back up PostgreSQL and verify that a restore works in isolation. Keep the existing signing secret, account data and session table.
2. Run `backend/sql/add-recovery-email.sql` with stop-on-error enabled before switching the API release. It adds a nullable field. Never backfill it from the old email verification flag. Older deployments could mark addresses verified without sending mail.
3. Use `NODE_ENV=production`, secure cookies, `EMAIL_VERIFICATION=true` and `EMAIL_DEV_CODES=false`. Disable schema sync, demo seeding and data reset. See `backend/.env.example` for mail settings. For Resend use a verified sender, a domain-restricted sending key on the server and `AUTH_MAIL_PROVIDER=resend`. Confirm both signup and recovery delivery in isolation.
4. Restrict CORS to deployed browser origins. Use `AUTH_PROXY=caddy` only behind a direct, loopback Caddy proxy. Restart the API and check database health at `/api/v1/health`. Confirm unauthenticated requests to `/api/v1/auth/me` return 401 with caching disabled.
5. Deploy the updated login clients. Confirm customer signup, code entry, recovery and sign-in on an actual device before distribution.

## Customer experience

New self-registrations require a six-digit email code. A valid customer invitation already confirms the address. Existing accounts keep their passwords and sessions. Customers who joined before verification was required should sign in and select **Account & privacy → Check or enable recovery** in the updated app. Entering the code enables recovery for that email. Admin, team and reseller accounts are excluded from public customer recovery.

**Forgot password?** sends a code to eligible customers. Codes expire in 15 minutes and allow five attempts. Resends have a one-minute cooldown per purpose and an overall cap of six emails per account per hour. A successful password reset signs out all devices. The customer then signs in with their new password.

## Regression and rollback

Build the backend first. Run `node --test test/auth-release.test.cjs` from the backend directory with `AUTH_TEST_DATABASE` pointing to a disposable PostgreSQL database on 127.0.0.1 with the current schema and a name starting with `ppm_auth_qa`. This test simulates mail. Without the variable the test skips.

If rollback is necessary, restore the previous API release and its compatible configuration together. Keep the new nullable column and all user data. Check service health and session access again. If the previous release cannot enforce verification, pause public registrations until the issue is resolved.
