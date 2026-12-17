// App entry. Things that must exist before any screen loads:
//  • LiveKit's WebRTC globals for calls (phone only; nothing on web)
//  • the snooze button's background handler, so a tap on "Snooze 10 min" works even when the app is closed
//    (Android runs only this bundle then, without any screen)
import "./src/lib/startupTiming";
import "./src/lib/calls/globals";
import "./src/lib/snooze";
import "expo-router/entry";
