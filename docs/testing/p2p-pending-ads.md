# P2P Test 1 — Pending ads

Use a separate development API with a fresh demo database. Keep real documents, payment details and accounts out of this test. Use the existing Android development client. No native build is needed.

## Local setup

1. Start NestJS on loopback with the disposable database, demo seeding enabled and external email and push delivery disabled. The examples below use port 4611.
2. Set `API_URL=http://127.0.0.1:4611` in the web test process and run Next.js on a separate port. Use a separate browser profile so a test login cannot replace a normal session cookie.
3. Forward ports 4611 and 8611 to the USB phone with `adb reverse tcp:4611 tcp:4611` and `adb reverse tcp:8611 tcp:8611`.
4. In the mobile process set `EXPO_PUBLIC_APP_ENV=p2p-test` and `EXPO_PUBLIC_API_URL=http://127.0.0.1:4611`. From `mobile`, run `npx expo start --dev-client --localhost --port 8611`. Open this project in the development client. This mode uses separate session storage and skips push registration. Restart Metro with your usual settings to return to the normal account.

## Test both roles

Use Rahul (customer) and GreenLeaf (active reseller) from the demo login screen. TechHub is the approved reseller control in a fresh seed.

1. On web, open **P2P market → My ads → Post an ad → Sell**. Enter a unique product, ₹100 per unit, quantity 2, minimum ₹100 and maximum ₹200. Leave payment account details empty. Choose **Save ad**.
2. Check **Pending verification** after reload. The ad should have no online switch. Sign in as the same user on Android and check **Market** (customer) or **P2P** (reseller) → **My ads**.
3. On Android, tap **Post an ad**. Use a different name, price ₹100 and quantity 2. Save and reopen **My ads** on both clients. Both ads should be pending.
4. Use a separate buyer account. Check that neither ad appears in search or on the merchant page. Direct ad links must show an unavailable listing.
5. Confirm that an approved seller with a payment method can still publish. Manually paused ads must stay offline across a change in approval.

## API checks

Point `API_URL` at the disposable server. From the repository root run `node --test --test-concurrency=1 backend/test/06-p2p.e2e.mjs backend/test/21-p2p-listings.e2e.mjs` once against a fresh seed. The tests create records and expect TechHub to start without payment details. They check visibility, image access, direct orders, activation attempts, offers against Buy ads and the existing trading flow.
