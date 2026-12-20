# P2P Test 2 — Local camera check

This development exercise detects one face, a two-eye blink, the requested head turn and a return to center. A camera result does not establish identity or proof of liveness. A client can fabricate a result and replayed or generated media may fool the detector. Never grant selling rights with this result. Production needs a trusted verification service and server-side result validation.

## Prepare the local test

1. Follow the separate [P2P demo setup](./p2p-pending-ads.md) with a local PostgreSQL database and a pending Sell ad. Use the same demo user on both devices.
2. From `backend` install the locked development dependencies and run `npm run prepare:camera`. This downloads the pinned [MediaPipe Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker/web_js) model and checks its SHA-256. To use an existing model run `npm run prepare:camera -- path/to/face_landmarker.task`. The generated vendor files stay out of Git.
3. Set `P2P_FACE_CAMERA=true`, `P2P_SIMULATE_FACE=false`, `NODE_ENV=development` and `API_HOST=127.0.0.1` on the demo backend. Start it with the compiled API under `backend/dist` so that `../public/p2p-camera` is available. The local API must have permission to create the camera test table. Both flags default to off. Camera mode disables the [manual simulation](./p2p-face-simulation.md) and ignores its results.
4. Use `http://127.0.0.1:4611` for the web development server's `API_URL` and Expo's `EXPO_PUBLIC_API_URL`. On mobile set `EXPO_PUBLIC_APP_ENV=p2p-test`. Keep both ADB port forwards active. The camera requires a secure context such as localhost or a loopback address. The phone uses the existing in-app WebView. No external camera provider is contacted during the test.

## Manual checks

- In **Verification**, choose **Start camera check**. The app requests camera access only on this action. Cancel or decline access and confirm a retry is available. Camera failure never counts as a completed check.
- The preview prefers the front camera. Choose **Switch camera** to use the back camera. The front preview is mirrored. The back preview should be unmirrored. Each switch releases the previous camera and restarts movement detection. Switch back and confirm earlier steps do not carry over. With a single camera, the preview should recover and explain that the other camera is unavailable.
- Point the **front camera** at an empty wall or cover the selfie lens. Expect **No face detected** and an automatic return to **Verification** after six seconds without a face. Two visible faces should reset the sequence immediately and end it after 2.5 seconds. A single still photo should stall at the blink step. The full challenge lasts up to 25 seconds.
- Choose **Try again**. Look straight at the front camera, blink slowly with both eyes, turn your head toward the arrow and return to center. Check **Live face check passed** in **Verification** on the other device. Ads remain **Pending verification**.
- Before choosing files, select **Retake face check** to repeat it. After a pass, continue with [manual seller review](./p2p-seller-review.md). Avoid running the check simultaneously on both devices. A new attempt replaces the previous one.

## Automated checks

Run `node --test backend/test/p2p-face-camera.e2e.mjs tests/camera-bridge.test.mjs tests/camera-switch.test.mjs` from the repository root for synthetic landmark, WebView event and camera switching tests. To include the local API test, set `P2P_FACE_CAMERA=true` and `API_URL=http://127.0.0.1:4611` in the shell first. That test adds a sample listing and resets Farhan's demo check.

Only an attempt ID, requested direction, timestamp and outcome are needed for the exercise. The application processes video and landmarks on the device. The API drops the attempt ID and timestamp on completion. Expired attempts cannot be submitted. The camera endpoint receives no face image, voice or document. A separate submission sends the selected sample files to the admin for manual review.
