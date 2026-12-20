# P2P seller review in development

The customer and reseller flows use the same account-level review. Use sample documents and a local mail catcher. This is a development exercise. The camera checks movement on the device. The admin reads the uploads manually. There is no biometric identification, document authenticity API, bank integration or automatic approval.

## Automatic approval messages

The admin action **Approve & send email** sends one HTML email with a plain-text alternative. The customer or reseller gets a private notification after the approval transaction succeeds. Tapping it opens **Market → Verification**. An app that missed the event shows it on the next sign-in within 24 hours, once per device. A closed phone needs an active push registration.

Isolated Metro sessions skip push registration by default. To test seller alerts with a consenting Android tester, use the installed development client, a loopback API at the configured `EXPO_PUBLIC_API_URL` on 127.0.0.1, and `EXPO_PUBLIC_P2P_APPROVAL_PUSH=true` when starting Metro. Reload the app and sign in as the customer or reseller before approval. Check for a `p2p-only` registration on that session without printing its token. This sends a generic approval through Expo and Firebase. The app keeps it in the Android notification tray even in the foreground, where the in-app banner plays the chime. Sign out of the test account to unregister before switching environments. Turning off the Metro flag alone does not unregister an existing device.

For local Gmail delivery, keep the ordinary test inbox running. Before starting the development API, run the following command from the project root in that PowerShell session.

```powershell
$env:P2P_APPROVAL_GMAIL_ENV = (Resolve-Path 'backend/.env').Path
```

The file must contain the existing Gmail SMTP host, port (465 or 587), user and app password. Only seller approvals use the override. Built-in demo addresses use the local inbox. Use a test account with an address you control to check real delivery. An unavailable or invalid Gmail configuration keeps the approval pending for **Retry approval email**. Clearing the override restores the usual SMTP settings. Existing approvals are never re-emailed.

## Setup

1. Follow [the live camera setup](./p2p-face-camera.md) with an isolated PostgreSQL database on loopback. Use `NODE_ENV=development`, `API_HOST=127.0.0.1`, `P2P_FACE_CAMERA=true` and `P2P_SIMULATE_FACE=false`. The API creates the local review tables on startup. The previous approval path is unchanged on servers outside this mode.
2. Use Next development mode and the existing Expo development client with `EXPO_PUBLIC_APP_ENV=p2p-test`. Point both clients at the same local API. Restart Metro after changing the environment.
3. For a successful email test, set the API's `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` for a local test mailbox and restart it. Keep credentials out of source control. Without a configured sender or if SMTP rejects the message, the review remains approved with email pending. An admin can retry from the queue. SMTP acceptance is the trigger for enabling selling. It does not confirm inbox delivery.

## Test one seller at a time

1. As a customer, open **Market → My ads → Post an ad** and save a Sell listing. Check that another account cannot see or buy it.
2. Open **Market → Verification** or tap **Pending verification** in My ads. Complete **Live face check**. Select a sample PDF, JPG or PNG as the original ID. Select one combined three-month statement or three monthly files. Each file can be up to 5 MB. The form sends the files together only when you agree and select **Submit for admin review**.
3. Sign in as an admin on the other device. Open **Market → Verification → Seller reviews**. Check the name, email, role and each file. Downloaded files belong in a trusted local viewer. On a phone, choose a local PDF app in the device menu. Delete downloaded copies afterwards.
4. First use **Request corrections** and explain which file needs replacing. Leave out private details. The seller sees the reason and can resubmit. Old review links stop working.
5. Open every file on the new application, confirm the identity details and three months of bank statements, then select **Approve & send email**. An agent cannot approve or access files.
6. Try an unavailable local SMTP server. Check that ads remain private, restore SMTP and choose **Retry approval email**. Check the seller's address and subject in the local inbox. Emails contain no attachments.
7. Confirm **Ready to sell** in **Market → Verification**. If the seller has no payment destination, add one in **Market → Profile**. Pending online ads can now be purchased. A manually paused ad stays paused. A second Sell ad needs no further review.
8. Repeat for an active reseller and switch the web and phone roles.

## Data and automated tests

Review files have their own encrypted database records and a local API key file named `.seller-review.key` outside the served assets. Keep the key private and stable while reviews are pending. The API deletes each submission's files when the admin approves or returns it. Browser downloads, backups and external PDF viewers may retain copies. Never use real identity documents or bank statements in this test.

The focused test requires a **fresh disposable demo database**. Run the local API with camera mode enabled on port 4663, a test-only username and password for SMTP at 127.0.0.1 port 26524, and email sign-up verification disabled. Keep that SMTP port free. The suite intentionally tests a refused connection first and then starts a local SMTP listener. In the test shell set `P2P_REVIEW_TEST=true`, `P2P_FACE_CAMERA=true`, `API_URL=http://127.0.0.1:4663`, `SMTP_HOST=127.0.0.1` and `SMTP_PORT=26524`. Run `node --test --test-concurrency=1 backend/test/p2p-face-camera.e2e.mjs backend/test/p2p-seller-review.e2e.mjs`. Use a separate fresh database for the existing customer and market regression suites, which require unverified demo sellers.
