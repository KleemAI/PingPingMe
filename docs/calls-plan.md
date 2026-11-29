# Plan: voice, video and group calls in chat (LiveKit)

> **Status (2026-11-28): backend v1 done.** `backend/src/calls/` (CallsService, CallsController, livekit.ts), tables
> `chat_calls` / `chat_call_participants` (not `calls`: an older experiment left a different `calls` table in the dev
> database), `call` jsonb on personal and group messages, env `CALL_RING_SECONDS` / `CALL_RING_GROUP_MAX` /
> `CALL_MAX_VIDEO` / `CALL_MAX_VOICE`, e2e `backend/test/24-calls.e2e.mjs`. Differences from the plan below: no support
> calls, invites, history endpoint, glare-by-event or quota in v1; a second call between the same two people (or into a
> group with a call going on) joins the existing call; a silent ring (callee blocked the caller) is stored as
> `no_answer` but shown to the caller as `missed`; answered calls don't count towards the 3-per-10-minutes limit; a
> personal call to someone already on a call ends at once as `busy` and POST /calls then returns no `join`.

### 0. Decisions
- **Media server: self-hosted open-source LiveKit** (decided 2026-11-28; no LiveKit Cloud, so no monthly minute limit). Setup steps: [livekit-self-host.md](livekit-self-host.md).
  - LAN dev, P0 and e2e: `livekit-server --dev --bind 0.0.0.0 --node-ip <Wi-Fi IP>` on this PC (devkey/secret, `ws://<PC IP>:7880`).
  - Production: one Ubuntu VPS in an India region (Mumbai/Bangalore), two DNS names (main + TURN), generator `livekit/generate` (Caddy + Redis + livekit.yaml), ports 80/443/7881 tcp, 3478 udp, 50000-60000 udp. The backend can move to the same VPS, which also removes the "home PC is off" risk. Only the `LIVEKIT_*` env changes between dev and production.
  - Because there is no Cloud quota, the "quota guard" below becomes optional (keep the minutes counter for reports).
- **No webhooks in v1** (the trycloudflare URL changes on every start). Truth comes from client reports plus a server reconcile loop (`listParticipants` every ~20 s per non-ended call) plus the ring timeout plus a boot sweep. Add a webhook only once a named tunnel or VPS exists.
- **Signalling:** state changes go through REST `/calls/*` inside `UnitOfWork.write`, scoped with `tx.onlyUsers` / `tx.onlyGroup`. Delivery goes through `AlertBus.emit` to `user:<id>`, plus push.
  - No `@SubscribeMessage` handlers, and `handleDisconnect` stays empty.
  - Events use the `call:` prefix (`"busy"` is already taken).
- **v1 scope:**
  - personal calls: customer↔team and team↔team, plus customer↔customer only if a chat already exists
  - group calls
  - customer→support
- **Out of v1:** reseller calls, P2P order calls, recording, screen share, iOS killed-app ringing.

### 1. Backend
**1.1 Config.**
- `env.ts` getters: `livekitUrl`, `livekitApiKey`, `livekitApiSecret`, `callsEnabled` (all three set), `callRingSeconds`=45, `callMaxVideo`=16, `callMaxVoice`=32, `callRingGroupMax`=32, `callMonthlyMinutes`=5000.
- `.env.example` gets a "Calls (LiveKit)" section.
- Run `npm i livekit-server-sdk@2.20.1`.
- `LIMITS.callStart` = 10/min per user, `LIMITS.callTarget` = 3 per caller→callee per 10 min, `LIMITS.callInvite` = 20/min.

**1.2 Entities** (`call.entity.ts`, added to ENTITIES and exported; DB_SYNC creates them):
- **`calls`:**
  - id `newId("call")`
  - kind `personal|group|support`
  - personal_chat_id / group_id / conversation_id
  - media `audio|video`
  - created_by
  - state `ringing|active|ended`
  - end_reason `completed|missed|declined|cancelled|busy|failed|no_answer`
  - room
  - max_participants
  - created_at / answered_at / ended_at
  - participant_minutes
  - indexes (state), (group_id,state), (personal_chat_id)
- **`call_participants`:**
  - (call_id, user_id) unique
  - state `ringing|accepted|declined|missed|busy|left`
  - rung bool
  - accepted_session_id
  - invited_by
  - joined_at / left_at
  - index (user_id,state)
- **`call jsonb null`** on personal_messages, group_messages and inbox messages: `{callId, media, outcome, durationMs, participants}`. Group rows also get `system=true`.

**1.3 CallsService / CallsController** (`@Controller("calls") @AllowCustomer()`, registered flat in app.module):
- `POST /calls` `{target:{type:"personal",userId}|{type:"group",groupId}|{type:"support"}, media}` returns `{call, join:{url,token}}`. The caller connects immediately and plays a local ringback.
- `POST /calls/:id/accept`, which returns a token for this session only, and `/decline`, `/leave` and `/end`. End is allowed for the creator; in groups also for group admins, as "end for all".
- `POST /calls/:id/invite {userIds}` and `POST /calls/:id/join`. Join is for group members on an active group call, and the participant row is created on demand.
- `GET /calls/:id` is for participants and group members only. `GET /calls?before&limit` returns history, which excludes `rung=false` rows on the callee side. `GET /calls/active` returns my ringing incoming calls plus active calls in my groups.

**Access rules** (neutral AppErrors):
- **Personal:**
  - Both users pass `canChat`; resellers get 403 "Calls aren't available".
  - The two users must already have a personal chat or share a group.
  - If the caller blocked the callee: 400 "Unblock to call".
  - If the callee blocked the caller: the call is created with `rung=false`. No event and no push. The caller never sees busy or declined; the call times out as `no_answer`, and only the caller gets a log.
- **Group:**
  - Add a public `GroupsService.assertMember(tx, groupId)`, which throws notFound("Group").
  - Announcement groups: only community admins can start a call.
  - Ring members only when `member_count ≤ callRingGroupMax`. Members who blocked the caller (`whoBlocked`) get `rung=false`.
  - Larger groups get a system message "Call started · Join" and the banner.
  - Join over the cap returns 409 "Call is full".
- **Support:** run `refuseIfBlocked(contact)`. Ring the assignee, otherwise the online team sockets (`fetchSockets` on "team", max 10). If nobody is online, end immediately as `no_answer` and post a system note. The first accept wins under the lock; the others get `call:cancel answered_elsewhere`.
- **Busy:** if the callee has an `accepted` row in an active call, mark them busy (not applied to silent-ringed callees).
- **Glare:** if the callee has a ringing outgoing personal call to the caller, accept that call instead of creating a new one.
- **Quota:** if `callsEnabled` is false or the month's minutes reach the limit, return 503 "Calls are unavailable right now".

**State machine:**
- **Start:** ringing. The caller row is accepted, the callee rows are ringing.
- **Accept:** the call becomes active and `answered_at` is set. Other devices get `call:update`.
- **Decline:** in 1:1 the call ends `declined`; in a group only that row changes.
- **Ring timeout:** an in-memory `setTimeout` is scheduled in afterCommit. It moves rows still ringing to missed, and a 1:1 call with no answer ends `missed`, or `no_answer` for a silent ring.
- **Cancel by caller:** the call ends `cancelled`, and callees see it as missed.
- **Leave:** in 1:1 either side leaving ends the call `completed`. In a group the call ends when no accepted rows remain.
- **Reconcile loop:** every 20 s, `listParticipants` for each non-ended call. An accepted user absent for at least 2 checks is marked left. An empty room ends the call. The same check runs at boot, together with a sweep of expired ringing rows.
- **Block during a call** (pm.block hook) and **group removal:** end or kick through `removeParticipant`.

**On end** (same transaction):
- Write the call log message to the chat, group or conversation. It follows `disappear_seconds`, and for silent-ringed calls it is hidden from the callee.
- Update `participant_minutes`.
- After commit, `deleteRoom` (try/catch). Send a missed-call push "Missed voice call from X" (`type:"pm"`/`"group"`), except for silent rings.

**Token:**
```ts
new AccessToken(key, secret, {
  identity: `${user.id}:${sessionId}`,
  name: user.name,
  ttl: "2m",
  attributes: { userId: user.id, role: user.role },
}).addGrant({
  room,
  roomJoin: true,
  canPublish: true,
  canSubscribe: true,
  canPublishData: true,
  canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
});
```
- Tokens are issued only for a participant row (or group membership) on a non-ended call, and only to the accepting session.
- Use the SDK's enum or string type for `canPublishSources`.
- `createRoom({name, emptyTimeout:60, departureTimeout:20, maxParticipants})` runs before the first token. On failure, return 503 and roll back.

**Events:** `call:incoming {call, from, group?}`, `call:update {call}`, `call:cancel {callId, reason}`, `call:ended {callId, reason, durationMs}`.

**Push:**
- Extend the push type with `ttl`, `priority` and `dataOnly`.
- P1: a visible push on the `calls_v1` channel, `ttl` = ring seconds, `data:{type:"call", callId, media, from}`, sent to rung users only.
- On answer, cancel or timeout: a data-only `{type:"call_cancel", callId}` push.
- P4: data-only, high priority, no title or body.

### 2. Mobile
**2.1 Packages and config** (new EAS dev build):
- Install: `npx expo install @livekit/react-native@3.2.0 @livekit/react-native-webrtc@150.2.0 @livekit/react-native-expo-plugin@1.2.0 livekit-client@2.25.0`.
- app.json plugins: add `["@livekit/react-native-expo-plugin",{"android":{"audioType":"communication"}}]`. No `@config-plugins/react-native-webrtc`.
- Update the expo-audio mic string ("voice notes and calls") and the image-picker camera string ("photos and video calls").
- Android permissions:
  - CAMERA, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, BLUETOOTH_CONNECT
  - FOREGROUND_SERVICE, FOREGROUND_SERVICE_MICROPHONE, FOREGROUND_SERVICE_CAMERA
  - P4: USE_FULL_SCREEN_INTENT
- iOS infoPlist: camera and mic strings, `UIBackgroundModes:["audio"]` (voip only in P4b).
- `mobile/src/lib/calls/globals.native.ts` (`registerGlobals()`) plus an empty `globals.ts`, imported in `mobile/index.js` right after the snooze import.
- All LiveKit imports live in `*.native.ts(x)` files. Call buttons are hidden when `Platform.OS==="web"`.

**2.2 State:**
- `lib/callEvents.ts` emitter, fed from the socket in `store.tsx`.
- `lib/calls/CallProvider.native.tsx` holds the state machine `idle|outgoing|incoming|connecting|in_call` and the Room.
- **Connect:** stop all expo-audio players and recording, suppress reminder voice, run `AudioSession.startAudioSession()`, then `room.connect(url, token, {adaptiveStream:true, dynacast:true})`.
- **Cleanup:** `disconnect`, `stopAudioSession`, re-enable reminders.
- Busy auto-decline when already in a call. `GET /calls/active` runs on start, on socket `ready` and on AppState `active`.
- Request permissions before start or accept (mic, camera if video, `BLUETOOTH_CONNECT`). If the mic is denied, abort with a toast.

**2.3 Buttons:**
- **people/[id].tsx:** call and video icons before the ellipsis in a gap-16 row. If I blocked them, the buttons show "Unblock to call".
- **group/[id].tsx:** the same icons. Hidden for announcement groups unless admin. Above the ring threshold, "Start call" sits in a menu. A "Join call (n)" banner shows when a call is active.
- **shop/support.tsx:** headerRight call icon, enabled after P3.
- **PeopleList:** "Calls" history segment.
- No buttons in (team)/chat/[id] for non-app contacts. P2P chat is out of scope.

**2.4 Incoming UI:**
- `components/IncomingCall.native.tsx` is mounted next to `<NewOrderAlert/>`, with Accept, Decline and, for video, "Accept as voice".
- Looped `ringtone.wav` through expo-audio plus a `Vibration` pattern. Every event or action stops it.
- `push.ts`:
  - `case "call"` → `GET /calls/:id`: ringing opens the overlay, otherwise a missed toast.
  - `call_cancel` → dismiss the notification.
  - Channel `calls_v1` (MAX importance, ringtone, vibration, lockscreen PUBLIC).

**2.5 Call screen:**
- `app/call/[id].tsx` is a fullScreenModal with `gestureEnabled:false`.
- Controls:
  - mute
  - camera on/off
  - flip (`restartTrack({facingMode})`)
  - audio route (`AudioSession.selectAudioOutput` / iOS route picker)
  - end
  - add people
  - participants
- **Video layout:** 1:1 is remote full screen with a local PiP. Groups use a 2x2 or 3x3 grid, paginated beyond 9, with off-page tiles `setSubscribed(false)`. Video is capped at 16.
- **Status:** voice layout with timer, Ringing/Connecting/Reconnecting states and connection quality.
- **Minimize:** back keeps the room and shows a "Return to call" bar.

**2.6 Background:**
- **P2:** local Expo module `mobile/modules/call-service` (Kotlin, reminder-voice precedent). It starts an FGS of type `microphone|camera` at connect while the app is in the foreground, with an ongoing "On call" notification and a Hang up action. It stops on disconnect.
- **P4 Android killed-app ringing:**
  - The backend sends a data-only, high-priority Expo push.
  - expo-notifications `registerTaskAsync` (headless JS, defined in `index.js` like snooze) calls `call-service.showIncoming()`.
  - That posts a CallStyle notification with `fullScreenIntent` → app → IncomingCall. Answer and decline actions post to the API.
  - Battery-optimisation guide for OEMs.
- **P4b iOS:** spike `expo-callkit-telecom` (CallKit + PushKit, voip mode, Apple VoIP key, `push_tokens.platform="ios-voip"`), following its LiveKit audio guide. Only with an Apple Developer account.

### 3. Web (Next.js root)
- `npm i livekit-client@2.25.0 @livekit/components-react@2.9.26 @livekit/components-styles`.
- Expose the socket in `lib/client/store.tsx`.
- `components/IncomingCall.tsx` follows the NewOrderAlert pattern: `Audio` ringtone plus the `Notification` API plus a title flash, with an autoplay-blocked fallback.
- `components/CallRoom.tsx` overlay with `LiveKitRoom` + `VideoConference`.
- Buttons in People.tsx (personal and group) and in `c/chat/page.tsx` (support). Render call logs in Thread.tsx.

### 4. Chat log rendering
- A compact row with a phone or video icon, red when missed: "Missed voice call", "Voice call · 4:12", "Video call · 6 people · 25:03". Tap to call back, or "Join" while a group call is active.
- List preview text has no emoji: "Missed voice call".

### 5. Testing
**`backend/test/23-calls.e2e.mjs`** runs against `livekit-server --dev` (or RoomService stubbed when `LIVEKIT_URL` is unset) with `CALL_RING_SECONDS=3`, after `/dev/reset`. Cases:
1. JWT claims: room, identity `user:session`, exp ≤ 2 min, sources.
2. `call:incoming` over socket.io-client.
3. accept → update → end, then a completed log appears in /people.
4. Timeout gives missed on both sides.
5. A blocked caller gets 200 and no socket event or push for the callee, ends `no_answer`, never gets busy, and nothing appears in the callee's history.
6. A reseller gets 403.
7. A user with no existing chat gets 403.
8. A non-member gets 404 Group; an announcement non-admin gets 403.
9. Busy.
10. Glare merge.
11. Support race: exactly one winner.
12. Fake Expo :4199 gets `calls_v1` with ttl, then `call_cancel`.
13. 429 on start and on per-target limits.
14. Quota exhausted gives 503.
15. `GET /calls/:id` by an outsider gets 404.

**Manual matrix:**
- two Android phones on Wi-Fi (LAN dev), then phone on 4G with Cloud
- browser↔phone
- background, locked, killed (P4)
- OEM phone (Xiaomi or Vivo)
- GSM call interruption
- Bluetooth and speaker
- Wi-Fi→4G handover
- 8-person video on a low-end device
- multi-device accept
- a reminder firing during a call

### 6. Milestones
| # | Phase | Days |
|---|---|---|
| P0 | Spike: SDK 58 / RN 0.88 New Arch build with LiveKit + plugin, hardcoded token, 2 phones audio+video, FGS mic proof. Go/no-go | 2-3 |
| P1 | Backend core (all of §1 except support), e2e 23 | 4-5 |
| P2 | Mobile 1:1 + web 1:1 (test peer), call-service FGS, logs, push tap | 7 |
| P3 | Group calls + support calls (web+mobile), history tab, quota guard | 5 |
| P4 | Android killed-app ringing (data push + headless task + CallStyle FSI), OEM guide, Play declarations | 4-5 |
| P4b | iOS CallKit/PushKit (optional, needs Apple account) | 5+ (high risk) |
| P5 | Polish, webhooks once a stable URL exists, chat/group mute (muted users are not rung) | 3 |

Usable Android+web 1:1 calling takes about 14 days, and the full Android v1 about 26-28 days.

### 7. Risks
- **LiveKit RN on New Arch / RN 0.88 is unproven.** P0 is the gate.
- **Ringing reliability.** Android killed-app ringing depends on FCM high-priority data and OEM battery policy, and the full-screen intent needs a Play declaration (plus the existing USE_EXACT_ALARM scrutiny).
- **Self-hosted server capacity and upkeep** (no minute caps, but the VPS size and bandwidth set the limit; updates and outages are ours). Load-test with `lk load-test` before launch.
- **The home PC is a single point of failure** for starting and ringing calls.
- **Calls are not E2E**; the UI says so.
- **Block privacy** depends on no busy, history or push leaks; covered by tests.
- **Audio session conflicts** with expo-audio, voice notes and spoken reminders.

### 8. Open questions for the user
1. Roles: are customer↔team, team↔team, group calls and customer→support right? Are customer↔customer calls allowed only with an existing chat? Are resellers definitely excluded from v1?
2. Is LiveKit Cloud (media on a third-party server) acceptable, or is there a VPS/domain budget for self-hosting?
3. Is a stable domain or named tunnel possible (for webhooks)?
4. Is ringing with the app closed needed in v1? Is iOS in scope, and is there an Apple Developer account?
5. Are the limits right: 16 video / 32 voice, ringing only in groups of ≤32 members?
6. Add chat/group mute now? Is recording or screen share ever wanted?