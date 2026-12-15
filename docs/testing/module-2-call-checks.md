# pingpingme · Module 2 call checks

Use the development backend and Chrome on the same computer. Connect the Android development phone by USB with Metro and reverse forwarding active. Use the Rahul and Nisha demo accounts. Each person should approve any use of their camera, microphone and screen. Keep private data off-screen. Do not send local meeting links outside the test setup.

## Check 1 · Background sound

1. Close extra demo tabs. Put on headphones or separate the phone from the computer. Leave the phone speaker off.
2. Place a voice call from Chrome. Wait for the outgoing sound to finish before answering.
3. Speak both ways, then stay quiet for 10 seconds. Check that neither side hears repeated tones.
4. Mute Chrome for 10 seconds. Unmute and mute Android for 10 seconds. Report which mute changed the noise and which side heard it.
5. End the call and repeat from Android. Try speaker mode separately. If the sound returns only on speaker, record the distance and volume.
6. Check that the ringtone, order alerts and message chimes do not play during the call.

## Check 2 · Encryption and reconnect

Open More and compare the entire verification code on both devices privately. Both sides should show the same code. Check speech, mute, camera on/off, reconnect and ending from either side. Never send the verification code in a screenshot.

## Check 3 · Links and QR

Choose Calls → New or scheduled call. Leave time blank, choose voice or video and create the link. Use the QR or copy the URL. On the other device choose Calls → Join with link and paste it. The host joins first. A preview must never start the microphone or camera. A revoked or ended link must stop working. Development URLs use loopback, so a scan on a phone requires USB forwarding. A normal external phone cannot open that local URL.

## Check 4 · Scheduling

Choose a local time at least seven minutes ahead. Use the guest preview to opt into reminders. Check the reminder around five minutes before the start. An early Join must be rejected. Cancel a second reminder and revoke its link. The browser needs an open signed-in page. Phone push delivery depends on the local push configuration.

## Check 5 · Video and participants

Start a video meeting. Minimize and navigate inside pingpingme. Also choose More → Picture-in-picture to test switching apps on supported devices. Verify the floating tile, restore, switch camera and try emoji reactions. Try Mute for me and Listen. Host mute should allow the guest to unmute. Removal should disconnect the guest and block re-entry. Test adding a third participant only with another approved test account. Confirm speaking participants are prioritized and that a late join or decline does not hang up the others.

## Check 6 · Screen sharing

Share a non-private test window and check that permission is required. On Chrome enable tab audio under More and select an audio-capable tab. On Android 10 or later use Share → Include audio in the updated APK. Only eligible media and game sounds are mixed. Muting the Android microphone silences this mix. Stop through Android and through the app separately. Check that sharing and playback stop immediately.

## Automated checks

- Run `node --test tests/local-calls.test.mjs tests/call-meetings.test.mjs`.
- After compiling the backend, run `node --test backend/test/call-invites.test.cjs`.
- With Playwright available, local demo sessions authorized and LOCAL_WEB_ORIGIN set to http://127.0.0.1:3000, run `node tests/local-secure-calls.mjs` and repeat with `--meeting`. UI_CHROME can specify a local Chrome executable. The browser uses simulated devices. These flows create demo call records.

## Development limitations

The media secret is shared using existing registered device keys. The server keeps sealed packets in process memory. Restarting the server during a meeting can interrupt key exchange. The server still sees call metadata. Compare codes privately, and do not treat this implementation as independently audited. Test physical audio quality, OS capture permission and sharing on real hardware before release. The floating tile operates inside pingpingme. A separate picture-in-picture action requires browser or Android support. Android playback capture uses the pinned WebRTC library's controller and must be retested on SDK changes. iOS system audio capture and iOS system-wide picture-in-picture are outside this Android development build.
