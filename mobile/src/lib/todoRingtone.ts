import { Asset } from "expo-asset";
import { File, Paths } from "expo-file-system";

export const TODO_RINGTONES = {
  temple: { label: "Temple Bell" },
  mograFlute: { label: "Mogra Flute", asset: require("../../assets/sounds/mogra_flute.wav") as number },
  silkStrings: { label: "Silk Strings", asset: require("../../assets/sounds/silk_strings.wav") as number },
  moonlitKeys: { label: "Moonlit Keys", asset: require("../../assets/sounds/moonlit_keys.wav") as number },
  sweet: { label: "Sweet Melody", notes: [523, 659, 784, 659], beat: 0.36, overtone: 2, brightness: 0.07 },
  monsoonRomance: { label: "Monsoon Romance", asset: require("../../assets/sounds/monsoon_romance.wav") as number },
  dholakSwing: { label: "Dholak Swing", asset: require("../../assets/sounds/dholak_swing.wav") as number },
  gulabiDawn: { label: "Gulabi Dawn", asset: require("../../assets/sounds/gulabi_dawn.wav") as number },
  kesarSky: { label: "Kesar Sky", asset: require("../../assets/sounds/kesar_sky.wav") as number },
  palki: { label: "Palki", asset: require("../../assets/sounds/palki.wav") as number },
  shaamCafe: { label: "Shaam Café", asset: require("../../assets/sounds/shaam_cafe.wav") as number },
  chaandni: { label: "Chaandni", asset: require("../../assets/sounds/chaandni.wav") as number },
  mangoRain: { label: "Mango Rain", asset: require("../../assets/sounds/mango_rain.wav") as number },
  neelam: { label: "Neelam", asset: require("../../assets/sounds/neelam.wav") as number },
  silkenRaag: { label: "Silken Raag", asset: require("../../assets/sounds/silken_raag.wav") as number },
  mehndiGlow: { label: "Mehndi Glow", asset: require("../../assets/sounds/mehndi_glow.wav") as number },
  paperBoats: { label: "Paper Boats", asset: require("../../assets/sounds/paper_boats.wav") as number },
  honeyVeena: { label: "Honey Veena", asset: require("../../assets/sounds/honey_veena.wav") as number },
  marineDrive: { label: "Marine Drive", asset: require("../../assets/sounds/marine_drive.wav") as number },
  noor: { label: "Noor", asset: require("../../assets/sounds/noor.wav") as number },
  pehliDhoop: { label: "Pehli Dhoop", asset: require("../../assets/sounds/pehli_dhoop.wav") as number },
  gulmohar: { label: "Gulmohar", asset: require("../../assets/sounds/gulmohar.wav") as number },
  cloudLetters: { label: "Cloud Letters", asset: require("../../assets/sounds/cloud_letters.wav") as number },
  rosewater: { label: "Rosewater", asset: require("../../assets/sounds/rosewater.wav") as number },
  resham: { label: "Resham", asset: require("../../assets/sounds/resham.wav") as number },
  sundayRickshaw: { label: "Sunday Rickshaw", asset: require("../../assets/sounds/sunday_rickshaw.wav") as number },
  raatRani: { label: "Raat Rani", asset: require("../../assets/sounds/raat_rani.wav") as number },
} as const;

type BuiltInRingtone = keyof typeof TODO_RINGTONES;
export type CustomRingtone = { id: `custom-${string}`; name: string };
export type RingtoneDraft = CustomRingtone & { samples: Uint8Array };
export type TodoRingtone = BuiltInRingtone | CustomRingtone["id"];
export const CUSTOM_RINGTONE_SECONDS = 10;
export const CUSTOM_SAMPLE_RATE = 24_000;
export const TODO_RINGTONE_VERSION = "todo-ringtone-v7";
const SYNTH_RINGTONE_SECONDS = 3;
const DEFAULT_RINGTONE: TodoRingtone = "mograFlute";
const listeners = new Set<(value: TodoRingtone) => void>();
const setting = () => new File(Paths.document, "todo-ringtone.txt");
const taskSettings = () => new File(Paths.document, "todo-task-ringtones.json");
const taskListeners = new Set<() => void>();

type TaskReminderSettings = { ringtone?: TodoRingtone | null; speakTitle?: boolean };

function isBuiltIn(value: unknown): value is BuiltInRingtone {
  return typeof value === "string" && Object.hasOwn(TODO_RINGTONES, value);
}

const customFile = (id: CustomRingtone["id"]) => new File(Paths.document, `todo-${id}.pcm`);
const validSize = (size: number) =>
  size >= CUSTOM_SAMPLE_RATE / 2 && size <= CUSTOM_SAMPLE_RATE * 2 * CUSTOM_RINGTONE_SECONDS && size % 2 === 0;

// One imported sound stays available when switching back to a built-in tone.
function readPreferences(): { value: TodoRingtone; custom?: CustomRingtone } {
  try {
    const raw = setting().textSync();
    if (isBuiltIn(raw)) return { value: raw }; // Original plain-text setting.
    const { value, custom } = JSON.parse(raw);
    if (typeof custom?.id === "string" && /^custom-[a-f0-9-]{36}$/.test(custom.id)
        && typeof custom.name === "string" && validSize(customFile(custom.id).size)) {
      return { value: value === custom.id || isBuiltIn(value) ? value : DEFAULT_RINGTONE, custom };
    }
    if (isBuiltIn(value)) return { value };
  } catch { /* New install or unavailable storage. */ }
  return { value: DEFAULT_RINGTONE };
}

export function getTodoRingtone() {
  return readPreferences().value;
}

export function getCustomRingtone() {
  return readPreferences().custom;
}

export function todoRingtoneLabel(value: TodoRingtone) {
  return isBuiltIn(value) ? TODO_RINGTONES[value].label : getCustomRingtone()?.name ?? "Custom ringtone";
}

export function setTodoRingtone(choice: TodoRingtone | RingtoneDraft) {
  const previous = getCustomRingtone();
  const draft = typeof choice === "string" ? undefined : choice;
  const value = typeof choice === "string" ? choice : choice.id;
  const custom = draft ? { id: draft.id, name: draft.name } : previous;
  if (!isBuiltIn(value) && value !== custom?.id) throw new Error("Missing custom ringtone");
  // A new ID also renews the preview, scheduled sound and Android channel caches.
  if (draft) {
    if (!validSize(draft.samples.byteLength)) throw new Error("Invalid custom ringtone");
    customFile(draft.id).writeSync(draft.samples);
  }
  try {
    setting().writeSync(custom ? JSON.stringify({ value, custom }) : value);
  } catch (error) {
    if (draft) customFile(draft.id).delete();
    throw error;
  }
  if (draft && previous && previous.id !== draft.id) {
    try { customFile(previous.id).delete(); } catch { /* Already removed. */ }
  }
  listeners.forEach((listener) => listener(value));
}

export function onTodoRingtone(listener: (value: TodoRingtone) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function todoRingtoneScope(server: string, accountId?: string) {
  return accountId ? JSON.stringify([server.replace(/\/+$/, ""), accountId]) : "";
}

function readTaskSettings(): Record<string, Record<string, unknown>> {
  try { return JSON.parse(taskSettings().textSync()) ?? {}; } catch { return {}; }
}

export function getTaskReminderSettings(scope: string): Record<string, TaskReminderSettings> {
  const tasks = scope ? readTaskSettings()[scope] : undefined;
  const custom = getCustomRingtone();
  const isTodoRingtone = (value: unknown): value is TodoRingtone =>
    isBuiltIn(value) || (!!custom && value === custom.id);
  return Object.fromEntries(Object.entries(tasks ?? {}).map(([taskId, value]) => {
    // Earlier versions saved a ringtone ID directly.
    if (isTodoRingtone(value)) return [taskId, { ringtone: value }];
    const settings = value as TaskReminderSettings | null;
    return [taskId, {
      ringtone: isTodoRingtone(settings?.ringtone) ? settings.ringtone : undefined,
      speakTitle: typeof settings?.speakTitle === "boolean" ? settings.speakTitle : undefined,
    }];
  }));
}

export function setTaskReminderSettings(scope: string, taskId: string, settings: TaskReminderSettings | null) {
  if (!scope) return;
  const all = readTaskSettings();
  const tasks = all[scope] ?? {};
  if (!settings && !Object.hasOwn(tasks, taskId)) return;
  if (settings) {
    if (JSON.stringify(settings) === JSON.stringify(tasks[taskId])) return;
    tasks[taskId] = settings;
  } else delete tasks[taskId];
  if (Object.keys(tasks).length) all[scope] = tasks;
  else delete all[scope];
  taskSettings().writeSync(JSON.stringify(all));
  taskListeners.forEach((listener) => listener());
}

export function onTaskReminderSettings(listener: () => void) {
  taskListeners.add(listener);
  return () => { taskListeners.delete(listener); };
}

function readPcmWav(bytes: Uint8Array) {
  const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (input.byteLength < 44 || input.getUint32(0) !== 0x52494646 || input.getUint32(8) !== 0x57415645) throw new Error("Invalid audio WAV");
  let sampleRate = 0;
  let channels = 0;
  let samples: Uint8Array<ArrayBufferLike> = new Uint8Array();
  let supported = false;
  for (let offset = 12; offset + 8 <= input.byteLength;) {
    const id = input.getUint32(offset);
    const size = input.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > input.byteLength) throw new Error("Incomplete audio WAV");
    if (id === 0x666d7420 && size >= 16) {
      channels = input.getUint16(start + 2, true);
      sampleRate = input.getUint32(start + 4, true);
      supported = input.getUint16(start, true) === 1 && input.getUint16(start + 14, true) === 16
        && (channels === 1 || channels === 2) && sampleRate >= 8_000 && sampleRate <= 48_000;
    }
    if (id === 0x64617461) samples = bytes.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  if (!supported || !samples.length || samples.length % (channels * 2)) throw new Error("Unsupported audio WAV");
  return { sampleRate, channels, samples };
}

function renderTempleBell(sampleRate: number, frames: number) {
  const tone = {
    strikes: [[0, 554, 1], [0.39, 554, 0.72], [1.42, 554, 1]],
    modes: [[1, 0.49, 0.48], [2.76, 0.35, 0.39], [5.4, 0.2, 0.16], [8.9, 0.09, 0.045]], attack: 0.003,
  } as const;
  const out = new Float32Array(frames);
  for (const [start, frequency, level] of tone.strikes) {
    const first = Math.round(start * sampleRate);
    for (const [ratio, strength, decay] of tone.modes) {
      const hz = frequency * ratio;
      if (hz >= sampleRate / 2) continue;
      const phaseStep = (2 * Math.PI * hz) / sampleRate;
      const falloff = Math.exp(-1 / (sampleRate * decay));
      let amplitude = level * strength * 14_000;
      for (let frame = first; frame < frames; frame++) {
        const attack = Math.min(1, (frame - first) / (sampleRate * tone.attack));
        out[frame] += Math.sin((frame - first) * phaseStep) * amplitude * attack;
        amplitude *= falloff;
      }
    }
  }
  return out;
}

/** Read a bundled mono clip once, before scheduling. Android's raw resources need a local file URI. */
const clips = new Map<number, ReturnType<typeof readPcmWav>>();
async function bundledClip(asset: number) {
  const cached = clips.get(asset);
  if (cached) return cached;
  const [{ localUri }] = await Asset.loadAsync(asset);
  if (!localUri) throw new Error("Missing ringtone file");
  const clip = readPcmWav(await new File(localUri).bytes());
  if (clip.channels !== 1) throw new Error("Expected a mono ringtone");
  clips.set(asset, clip);
  return clip;
}

/** Make a PCM WAV for the OS to play even when the app is closed. */
export async function todoRingtoneWav(ringtone: TodoRingtone | RingtoneDraft, speech?: Uint8Array): Promise<Uint8Array> {
  const title = speech ? readPcmWav(speech) : null;
  const sampleRate = title?.sampleRate ?? 24_000;
  const channels = title?.channels ?? 1;
  const samples = title?.samples ?? new Uint8Array();
  const tone = isBuiltIn(ringtone) ? TODO_RINGTONES[ringtone] : null;
  const clip = !isBuiltIn(ringtone)
    ? { sampleRate: CUSTOM_SAMPLE_RATE, samples: typeof ringtone === "string" ? await customFile(ringtone).bytes() : ringtone.samples }
    : tone && "asset" in tone ? await bundledClip(tone.asset) : null;
  // Mono PCM16 uses two bytes per frame. Keep the full phrase at the title's sample rate.
  const ringtoneFrames = clip
    ? Math.round(clip.samples.byteLength / 2 * sampleRate / clip.sampleRate)
    : SYNTH_RINGTONE_SECONDS * sampleRate;
  const pauseBytes = speech ? Math.round(sampleRate * 0.55) * channels * 2 : 0;
  const bytes = new Uint8Array(44 + samples.length + pauseBytes + ringtoneFrames * channels * 2);
  const wav = new DataView(bytes.buffer);
  wav.setUint32(0, 0x52494646); // RIFF
  wav.setUint32(4, bytes.length - 8, true);
  wav.setUint32(8, 0x57415645); // WAVE
  wav.setUint32(12, 0x666d7420); // fmt
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true); // PCM
  wav.setUint16(22, channels, true);
  wav.setUint32(24, sampleRate, true);
  wav.setUint32(28, sampleRate * channels * 2, true);
  wav.setUint16(32, channels * 2, true);
  wav.setUint16(34, 16, true);
  wav.setUint32(36, 0x64617461); // data
  wav.setUint32(40, bytes.length - 44, true);
  bytes.set(samples, 44);
  let offset = 44 + samples.length + pauseBytes;
  if (clip) {
    if (sampleRate === clip.sampleRate && channels === 1) {
      bytes.set(clip.samples, offset);
      return bytes;
    }
    // Other speech formats still need one continuous WAV at the title's rate and channel count.
    const source = new DataView(clip.samples.buffer, clip.samples.byteOffset, clip.samples.byteLength);
    for (let frame = 0; frame < ringtoneFrames; frame++) {
      const pos = frame * clip.sampleRate / sampleRate;
      const left = Math.floor(pos);
      const a = source.getInt16(left * 2, true);
      const b = source.getInt16(Math.min(left * 2 + 2, source.byteLength - 2), true);
      const sample = Math.round(a + (b - a) * (pos - left));
      for (let channel = 0; channel < channels; channel++) {
        wav.setInt16(offset, sample, true);
        offset += 2;
      }
    }
    return bytes;
  }
  if (!tone || !("notes" in tone)) {
    const rendered = renderTempleBell(sampleRate, ringtoneFrames);
    for (let frame = 0; frame < ringtoneFrames; frame++) {
      const fade = Math.min(1, (ringtoneFrames - 1 - frame) / (sampleRate * 0.22));
      const sample = Math.max(-32_768, Math.min(32_767, rendered[frame] * fade));
      for (let channel = 0; channel < channels; channel++) {
        wav.setInt16(offset, sample, true);
        offset += 2;
      }
    }
    return bytes;
  }
  const { notes, beat, overtone, brightness } = tone;
  const framesPerNote = Math.round(sampleRate * beat);
  const framesPerPhrase = notes.length * framesPerNote + Math.round(sampleRate * 0.28);
  for (let frame = 0; frame < ringtoneFrames; frame++) {
    const phraseFrame = frame % framesPerPhrase;
    const frequency = notes[Math.floor(phraseFrame / framesPerNote)] ?? 0;
    const time = (phraseFrame % framesPerNote) / sampleRate;
    const fadeOut = (ringtoneFrames - 1 - frame) / (sampleRate * 0.08);
    const envelope = Math.max(0, Math.min(time / 0.012, 1 - time / (beat * 0.84), fadeOut));
    const phase = 2 * Math.PI * frequency * time;
    const sample = (Math.sin(phase) + Math.sin(phase * overtone) * brightness * envelope) * envelope * 14_000;
    for (let channel = 0; channel < channels; channel++) {
      wav.setInt16(offset, sample, true);
      offset += 2;
    }
  }
  return bytes;
}
