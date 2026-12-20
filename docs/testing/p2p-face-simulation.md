# P2P Test 2 — Simulated live face check

Use the [isolated Test 1 setup](./p2p-pending-ads.md) with at least one pending Sell ad for each test seller. The simulation never opens a camera or takes a file. It stores only the seller ID and the simulated result in the test database.

## Setup

1. On the disposable NestJS process set `P2P_SIMULATE_FACE=true`, `NODE_ENV=development` and `API_HOST=127.0.0.1`. Use a loopback PostgreSQL URL with permission to create the test table. Restart the test API. Keep external email, push and email verification disabled.
2. Use Next.js in development mode and the Expo development client with `EXPO_PUBLIC_APP_ENV=p2p-test`. Restart Metro after changes if running with file watching disabled.
3. Keep the flag off for normal use. The API disables the simulation in production and when either host is remote. Switching the flag off hides the test result. It leaves seller approval unchanged.

## Cross-device test

1. Sign in as Rahul (customer) on both devices and open **My ads**. Verify the **Live face check** card appears once above the pending ads.
2. On web select **Start face check → Cancel**. Check that nothing changed. Then select **Start face check → Simulate failure**. Refresh and confirm **Face check failed**.
3. On mobile reopen **Market → My ads** and select **Try again → Simulate pass**. Expect **Face check passed** and a reminder that the ad stays private until seller approval.
4. Reopen **My ads** and **Profile** on web. Confirm the same result and that all unapproved Sell ads still say **Pending verification**. No buyer should see those ads.
5. Choose **Reset simulation** to restore **Start face check**. Repeat as GreenLeaf (reseller) using the **P2P** tab and swap the devices for the failure and retry steps.

## Automated API test

In the test shell, set `API_URL=http://127.0.0.1:4611` and `P2P_SIMULATE_FACE=true`. From the repository root run `node --test backend/test/p2p-face-simulation.e2e.mjs`. This creates a fictional customer and pending listings, and resets the demo Farhan reseller's simulation. Run only against the disposable demo database.
