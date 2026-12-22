# Seller verification on a deployed API

Use a dedicated staging database and fictional documents for testing. The on-device camera exercise checks for a blink and a prompted head turn. Its result comes from the client. It cannot establish identity, match an ID photo or replace independent checks by a reviewer.

The movement check expires 30 minutes after it starts. Sellers must use a current check for each submission, including corrections. An open review and a pending email can finish later. A disabled production review service blocks new approvals.

The queue and private file endpoint exclude inactive sellers and suspended resellers. Admins must open every file in the same application and confirm the identity and statement checks. Each successful file request creates a sensitive audit entry without file contents, file names or contact details. Clients preview files in memory using the bundled viewer. The server records file access, not evidence that a human actually reviewed the file. Return unreadable files for correction. The document rows are deleted on correction or approval. Pending files remain until a decision is made.

## Release setup

1. Build the backend with its locked dependencies and run `npm run prepare:camera` in the backend directory. Include `public/p2p-camera` with its generated vendor assets, `public/office` and `dist` in the release. Serve the API and camera assets over HTTPS. The reverse proxy must allow four 5 MiB files plus multipart overhead.
2. Keep a persistent random 32-byte binary key outside the checkout, public directory and release folder. Set `P2P_REVIEW_KEY_FILE` to its absolute path. Restrict read access to the API service and operators. Back it up separately. Replacing this key while a review is pending makes its documents unreadable.
3. Set `NODE_ENV=production`, `P2P_SELLER_REVIEW=true`, `COOKIE_SECURE=true`, `DB_SSL=true`, `DB_SYNC=false`, `ALLOW_RESET=false` and `SEED_DEMO=false`. Leave both simulation and development camera flags off. Behind a same-host reverse proxy, bind the API on loopback. The initial startup creates three tables if absent, named `p2p_test_camera_checks`, `p2p_seller_reviews` and `p2p_review_documents`. No existing data needs to be reset.
4. For Resend, set server-only `P2P_RESEND_FROM` to a verified sender and `P2P_RESEND_API_KEY` to a sending key scoped to its domain. With both omitted the system uses existing SMTP. The dedicated settings affect seller approval only. Missing credentials or provider failure keeps the review in `email_pending`. After correcting the configuration, restart the API and retry from the admin queue. A successful provider acknowledgement unlocks the seller. Inbox delivery and device receipt need separate checks.
5. Set `EXPO_PUBLIC_API_URL` to the exact HTTPS API origin when building the APK. Keep its Expo project, signing key, Android package and Firebase project consistent with the installed test app. For Next.js on a different origin, set `API_URL` to the API origin (Next exposes it as `NEXT_PUBLIC_REALTIME_URL`) and `P2P_REVIEW_WEB_ORIGIN` to the exact HTTPS web origin. Allow that web origin in CORS.
6. Check API health, camera page, model and WASM responses. Confirm anonymous requests to review documents receive 401. For rollback retain the previous release and the key. Preserve the database and review records.

## Acceptance checks

- Run the camera and seller verification tests under `tests` with Node 22 and TypeScript stripping. After compiling the backend run `node --test test/seller-release.test.mjs test/seller-push.test.mjs` from its directory.
- Run the camera and seller review end-to-end suites only on disposable demo data with the loopback SMTP test inbox and isolated API specified in the test files.
- On Android save a sell ad, open Market → Verification, grant camera access and complete the movement prompts. Upload a sample ID plus one combined statement or three sample monthly files and submit with consent.
- In a separate admin session open the files, request corrections, resubmit as the seller, then review all files and approve. Confirm the email, push and account status. Check from a buyer account that the ad appears only after approval and payment details are present.
