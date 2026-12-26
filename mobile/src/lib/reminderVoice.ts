import { Platform } from "react-native";
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import { createAudioPlayer } from "expo-audio";
import { ReminderVoice } from "../../modules/reminder-voice";
import { callBusy } from "./calls/events";
import { TODO_RINGTONE_VERSION, todoRingtoneWav, type RingtoneDraft, type TodoRingtone } from "./todoRingtone";

/**
 * Spoken to-do titles (KittenTTS 2, Indian languages) for reminder notifications.
 *
 * When a to-do or reminder is saved, the next notification sync asks the server to speak its title once and keeps
 * the WAV on the phone. The notification is then scheduled with that file as its sound, so when it rings — app
 * closed, phone locked — the phone just plays a saved file; no model is loaded at that moment.
 *  • iOS: the clip lives in Library/Sounds, where iOS looks up custom notification sounds by name.
 *  • Android: the clip lives in the app's files folder and gets its own notification channel whose sound it is
 *    (modules/reminder-voice), since Android 8+ takes the sound from the channel.
 *  • App open when it rings: the app plays the saved clip itself (see reminders.ts), whatever the channel does.
 * Without the Android module, the saved clip still plays in the foreground. Background alerts use the default sound.
 */

export type VoiceAuth = { server: string; token: string | null };
/** How to schedule a notification so it speaks: iOS sound name / Android channel, the saved file, and a change tag. */
export type Voice = { tag: string; hash: string; file: string; sound?: string; channelId?: string };
export type Prepared = { voices: Map<string, Voice>; keep: Set<string>; missing: number };
export type VoiceLogEntry = { at: number; text: string; result: string };

const CHANNEL_PREFIX = "voice-";
const FILE_PREFIX = "todo_voice_";
export const TITLE_VOICE_VERSION = "india-v2";
const RETRY_AFTER = 10 * 60_000; // after the server says "no voice service", don't ask again for a while
let pausedUntil = 0;

// what happened to the last few titles, for the in-app check (Reminders → Spoken reminders)
const log: VoiceLogEntry[] = [];
let lastOk: (Voice & { text: string }) | null = null;
const note = (text: string, result: string) => {
  log.unshift({ at: Date.now(), text, result });
  log.length = Math.min(log.length, 12);
};
export const voiceLog = () => [...log];
export const lastVoice = () => lastOk;
/** Until when clip downloads are paused (server said its voice service is off / limit reached). */
export const voicePausedUntil = () => pausedUntil;

// a test reminder's clip and channel survive syncs until it has rung
let pinned: { hash: string; until: number } | null = null;

// the user's choice: speak titles (default) or plain notifications only; kept in a small file on the phone
let enabled: boolean | null = null;
export const VOICE_LANGUAGES = {
  auto: "Automatic", as: "Assamese · অসমীয়া", bn: "Bengali · বাংলা", brx: "Bodo · बड़ो", doi: "Dogri · डोगरी",
  en: "English (India)", gu: "Gujarati · ગુજરાતી", hi: "Hindi · हिन्दी", kn: "Kannada · ಕನ್ನಡ",
  ks: "Kashmiri · کٲشُر", kok: "Konkani · कोंकणी", mai: "Maithili · मैथिली", ml: "Malayalam · മലയാളം",
  mni: "Manipuri · ꯃꯤꯇꯩꯂꯣꯟ", mr: "Marathi · मराठी", ne: "Nepali · नेपाली", or: "Odia · ଓଡ଼ିଆ",
  pa: "Punjabi · ਪੰਜਾਬੀ", sa: "Sanskrit · संस्कृतम्", sat: "Santali · ᱥᱟᱱᱛᱟᱲᱤ", sd: "Sindhi · سنڌي",
  ta: "Tamil · தமிழ்", te: "Telugu · తెలుగు", ur: "Urdu · اردو",
} as const;
export type VoiceLanguage = keyof typeof VOICE_LANGUAGES;
let language: VoiceLanguage = "auto";
const languageListeners = new Set<(value: VoiceLanguage) => void>();
const listeners = new Set<(on: boolean) => void>();
const activeClips = new Set<() => void>();
const settingFile = () => new File(Paths.document, "reminder-voice-setting.json");

export function stopReminderPlayback() {
  for (const stop of activeClips) stop();
}
/** Whether reminders should speak their title (the user's switch in Reminders → Spoken reminders). */
export function voiceEnabled() {
  if (enabled === null) {
    try {
      const f = settingFile();
      const saved = f.exists ? JSON.parse(f.textSync()) : {};
      enabled = saved.on !== false;
      if (typeof saved.language === "string" && Object.hasOwn(VOICE_LANGUAGES, saved.language)) language = saved.language;
    } catch { enabled = true; }
  }
  return enabled;
}
function saveVoiceSetting() {
  try { settingFile().writeSync(JSON.stringify({ on: enabled, language })); } catch {}
}
export function voiceLanguage() {
  voiceEnabled(); // load the shared preferences once, including older on/off-only files
  return language;
}
export function setVoiceLanguage(value: VoiceLanguage) {
  if (voiceLanguage() === value) return;
  language = value;
  lastOk = null;
  saveVoiceSetting();
  languageListeners.forEach((l) => l(value));
}
export function onVoiceLanguage(l: (value: VoiceLanguage) => void) {
  languageListeners.add(l);
  return () => { languageListeners.delete(l); };
}
export function setVoiceEnabled(on: boolean) {
  voiceEnabled();
  enabled = on;
  saveVoiceSetting();
  if (!on) stopReminderPlayback();
  listeners.forEach((l) => l(on));
}
export function onVoiceSetting(l: (on: boolean) => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** What gets spoken: the title without emoji and extra spaces (matches the server's cleaning). */
export const spokenText = (title: string) =>
  title.replace(/[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 160);

/** Background playback needs OS support. Foreground playback only needs the saved WAV. */
export const backgroundVoiceSupported = () => Platform.OS === "ios" || (Platform.OS === "android" && !!ReminderVoice);

function clipDir() {
  // iOS only plays custom notification sounds from the app bundle or <app>/Library/Sounds
  return Platform.OS === "ios"
    ? new Directory(Paths.document.uri.replace(/Documents\/?$/, "Library/Sounds"))
    : new Directory(Paths.document, "reminder-voice"); // files folder, not cache: the OS may empty the cache before it rings
}

async function hashOf(text: string) {
  return (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text)).slice(0, 16);
}

// A new pronunciation needs fresh title WAVs and Android channels, even for existing tasks.
const titleHashOf = (text: string, preferred: VoiceLanguage) => hashOf(JSON.stringify([TITLE_VOICE_VERSION, preferred, text]));

/** Fetch the spoken clip into `out`. Returns "" when saved, otherwise why not. */
async function download(text: string, out: File, auth: VoiceAuth, preferredLanguage: VoiceLanguage, options: { timeoutMs?: number; manual?: boolean } = {}): Promise<string> {
  if (!auth.token) return "not signed in";
  if (!options.manual && Date.now() < pausedUntil) return "server's voice service was off a moment ago (tries again in a few minutes)";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), options.timeoutMs ?? 60_000);
  try {
    const r = await fetch(`${auth.server.replace(/\/$/, "")}/api/v1/tts/clip`, {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", Authorization: `Bearer ${auth.token}` },
      body: JSON.stringify({ text, preferredLanguage }),
    });
    if (r.status === 503 || r.status === 404 || r.status === 429) pausedUntil = Date.now() + RETRY_AFTER; // off / old server / limit
    if (!r.ok) return `server answered ${r.status}${r.status === 503 ? " (voice service off: start tts\\start-tts.bat)" : ""}`;
    const data = new Uint8Array(await r.arrayBuffer());
    if (data.length < 1000) return "server sent an empty clip";
    // written completely before anyone (the channel, the notification) looks at it
    out.writeSync(data);
    if (out.size !== data.length) {
      try { out.delete(); } catch {}
      return "clip could not be saved on the phone";
    }
    if (options.manual) pausedUntil = 0;
    return "";
  } catch (e) {
    return ctl.signal.aborted ? "server took too long" : `no connection to the server (${String((e as Error)?.message ?? e).slice(0, 60)})`;
  } finally {
    clearTimeout(timer);
  }
}

/** One clip: the saved file (downloaded now if it isn't on the phone yet) → how to schedule with it. */
async function voiceFor(title: string, auth: VoiceAuth, dir: Directory, downloadUntil: number, ringtone?: TodoRingtone, keep?: Set<string>): Promise<{ hash: string; voice: Voice | null }> {
  const text = spokenText(title);
  if (!text && !ringtone) return { hash: "", voice: null };
  const preferred = voiceLanguage();
  const titleHash = text ? await titleHashOf(text, preferred) : "";
  const hash = ringtone ? await hashOf(JSON.stringify([TODO_RINGTONE_VERSION, ringtone, titleHash])) : titleHash;
  if (titleHash) keep?.add(titleHash);
  const file = new File(dir, `${FILE_PREFIX}${hash}.wav`);
  if (!(file.exists && file.size > 1000)) {
    const speech = ringtone && text ? new File(dir, `${FILE_PREFIX}${titleHash}.wav`) : file;
    if (text) {
      if (!(speech.exists && speech.size > 1000)) {
        const timeLeft = downloadUntil - Date.now();
        const why = timeLeft > 0 ? await download(text, speech, auth, preferred, { timeoutMs: timeLeft }) : "waiting: the server was slow, tries again shortly";
        if (why) { note(text, `✗ ${why}`); return { hash, voice: null }; }
      }
    }
    if (ringtone) file.writeSync(await todoRingtoneWav(ringtone, text ? speech.bytesSync() : undefined));
  }
  if (Platform.OS === "ios") {
    const voice = { tag: `voice:${hash}`, hash, file: file.uri, sound: file.name };
    if (text) { lastOk = { ...voice, text }; note(text, "✓ ready"); }
    return { hash, voice };
  }
  const res = await ReminderVoice?.createVoiceChannel(`${CHANNEL_PREFIX}${hash}`, (text ? `Spoken: ${text}` : "To-Do ringtone").slice(0, 60), "Plays the sound for this reminder", file.uri)
    .catch((e: unknown) => `error: ${String((e as Error)?.message ?? e).slice(0, 80)}`);
  // older app builds answer true/false, newer ones "ok:<channel id>" or the reason
  const channelId = res === true ? `${CHANNEL_PREFIX}${hash}` : typeof res === "string" && res.startsWith("ok:") ? res.slice(3) : "";
  const voice = channelId
    ? { tag: `voice:${hash}:${channelId}`, hash, file: file.uri, channelId }
    : { tag: `foreground:${hash}`, hash, file: file.uri };
  if (text) {
    lastOk = { ...voice, text };
    if (channelId) note(text, "✓ ready");
    else if (!ReminderVoice) note(text, "✓ ready while the app is open");
    else note(text, `✗ only ready while the app is open. Sound channel failed (${res || "unknown reason"})`);
  }
  return { hash, voice };
}

/**
 * Title → Voice for every title it worked for (others ring with the normal sound).
 * `keep` = clips to keep on the phone (also ones that failed this time, to retry); `missing` = titles without a voice.
 */
export async function prepareVoices(titles: string[], auth: VoiceAuth, budgetMs = 45_000, ringtone?: TodoRingtone): Promise<Prepared> {
  const out: Prepared = { voices: new Map(), keep: new Set(), missing: 0 };
  if (Platform.OS === "web") return out;
  const dir = clipDir();
  try { dir.create({ intermediates: true, idempotent: true }); } catch (e) {
    note("—", `✗ could not make the clip folder: ${String((e as Error)?.message ?? e).slice(0, 60)}`);
    return out;
  }
  // reminders must not wait long for voices: after the budget, the rest ring plainly now and get their voice on a retry
  const until = Date.now() + budgetMs;
  for (const title of new Set(titles)) {
    const r = await voiceFor(title, auth, dir, until, ringtone, out.keep).catch((e: unknown) => {
      note(spokenText(title), `✗ ${String((e as Error)?.message ?? e).slice(0, 80)}`);
      return { hash: "", voice: null };
    });
    if (r.hash) out.keep.add(r.hash);
    if (r.voice) {
      out.voices.set(title, r.voice);
      // Retry a failed native channel without losing the playable foreground clip.
      if (Platform.OS === "android" && ReminderVoice && !r.voice.channelId) out.missing++;
    }
    else if (r.hash || ringtone) out.missing++;
  }
  return out;
}

/** Remove clips and Android channels nothing uses any more (`keep` = clip hashes, `channels` = channel ids in use). */
export async function pruneVoices(keep: Set<string>, channels: Set<string> = new Set()) {
  if (Platform.OS === "web") return;
  const hashes = new Set(keep);
  const inUse = new Set(channels);
  // clips (and their channels) of a test reminder, and of reminders still showing in the notification shade:
  // deleting a channel would also remove its notifications from the shade
  const held = new Set<string>();
  if (pinned && pinned.until > Date.now()) held.add(pinned.hash);
  const scheduled = (await Notifications.getAllScheduledNotificationsAsync().catch(() => [])).map((r) => ({ request: r }));
  // (scheduled ones still here after a sync are planned, snoozed or the test one)
  for (const n of [...scheduled, ...(await Notifications.getPresentedNotificationsAsync().catch(() => []))]) {
    const m = String(n.request.content.data?.voiceUri ?? "").match(new RegExp(`${FILE_PREFIX}([0-9a-f]+)\\.wav$`));
    if (m) held.add(m[1]);
  }
  for (const h of held) hashes.add(h);
  const heldChannel = (id: string) => [...held].some((h) => id.startsWith(`${CHANNEL_PREFIX}${h}`));
  try {
    const dir = clipDir();
    if (dir.exists) {
      for (const f of dir.list()) {
        const m = f instanceof File && f.name.match(new RegExp(`^${FILE_PREFIX}([0-9a-f]+)\\.wav$`));
        if (m && !hashes.has(m[1])) f.delete();
      }
    }
  } catch { /* nothing to clean */ }
  if (Platform.OS === "android" && ReminderVoice) {
    await ReminderVoice?.removeVoiceSounds?.([...hashes].map((h) => `${FILE_PREFIX}${h}.wav`)).catch(() => 0);
    for (const ch of await Notifications.getNotificationChannelsAsync().catch(() => [])) {
      if (ch.id.startsWith(CHANNEL_PREFIX) && !inUse.has(ch.id) && !heldChannel(ch.id)) {
        await Notifications.deleteNotificationChannelAsync(ch.id).catch(() => {});
      }
    }
  }
}

/** Keep a test reminder's clip and channel through syncs for a while (call before preparing it). */
export async function pinTitle(title: string, ms = 30 * 60_000) {
  const text = spokenText(title);
  if (text) pinned = { hash: await titleHashOf(text, voiceLanguage()), until: Date.now() + ms };
}

/** Play a saved clip inside the app (app open when the reminder rings, or the in-app check). */
export function playClip(uri: string, onEnd?: () => void, ignoreVoiceSetting = false) {
  return !!startClip(uri, onEnd, ignoreVoiceSetting);
}

function startClip(uri: string, onEnd?: () => void, ignoreVoiceSetting = false) {
  // ringing or on a call: don't talk over it (the reminder still shows as a pop-up and in the notification list)
  if ((!ignoreVoiceSetting && !voiceEnabled()) || callBusy()) return;
  try {
    if (!new File(uri).exists) return;
    const player = createAudioPlayer(uri);
    let done = false;
    let lastTime = 0;
    let timeout: ReturnType<typeof setTimeout>;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      activeClips.delete(end);
      try { sub.remove(); } catch {}
      try { player.remove(); } catch {}
      onEnd?.();
    };
    const sub = player.addListener("playbackStatusUpdate", (s) => {
      if (s.didJustFinish) end();
      else if (!done && s.currentTime > lastTime) {
        lastTime = s.currentTime;
        clearTimeout(timeout);
        timeout = setTimeout(end, 30_000);
      }
    });
    activeClips.add(end);
    timeout = setTimeout(end, 30_000);
    try { player.play(); } catch { end(); return; }
    return end;
  } catch {
    return;
  }
}

let stopPreview: (() => void) | undefined;
let previewRequest = 0;

export function stopTodoRingtonePreview() {
  previewRequest++;
  stopPreview?.();
  stopPreview = undefined;
}

export async function previewTodoRingtone(ringtone: TodoRingtone | RingtoneDraft) {
  stopTodoRingtonePreview();
  const request = previewRequest;
  try {
    const draft = typeof ringtone !== "string";
    const file = new File(Paths.cache, `${TODO_RINGTONE_VERSION}-${draft ? "draft" : ringtone}.wav`);
    if (draft || !file.exists) file.writeSync(await todoRingtoneWav(ringtone));
    if (request !== previewRequest) return true;
    stopPreview = startClip(file.uri, () => { stopPreview = undefined; }, true);
    return !!stopPreview;
  } catch { return request !== previewRequest; }
}

/** Play a title on demand without creating a reminder or notification channel. */
export async function playTaskTitle(title: string, auth: VoiceAuth) {
  const text = spokenText(title);
  if (!text || !auth.token || Platform.OS === "web" || !voiceEnabled() || callBusy()) return false;
  const preferred = voiceLanguage();
  const hash = await titleHashOf(text, preferred);
  const saved = new File(clipDir(), `${FILE_PREFIX}${hash}.wav`);
  const temporary = saved.exists ? undefined : new File(Paths.cache, `todo-title-${Crypto.randomUUID()}.wav`);
  const file = temporary ?? saved;
  try {
    if (temporary && await download(text, temporary, auth, preferred, { manual: true })) return false;
    return await new Promise<boolean>((resolve) => {
      if (!playClip(file.uri, () => resolve(true))) resolve(false);
    });
  } finally {
    if (temporary?.exists) {
      try { temporary.delete(); } catch { /* The OS can clear the cache file later. */ }
    }
  }
}
