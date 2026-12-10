import { File, Paths } from "expo-file-system";

export const TODO_RINGTONES = {
  chime: { label: "Chime", notes: [660, 880, 1100], beat: 0.32, overtone: 2, brightness: 0.08 },
  bell: { label: "Bell", notes: [880, 660, 880], beat: 0.42, overtone: 2.76, brightness: 0.26 },
  pulse: { label: "Pulse", notes: [520, 520, 780], beat: 0.21, overtone: 3, brightness: 0.16 },
  sunrise: { label: "Sunrise", notes: [392, 494, 587, 784], beat: 0.34, overtone: 2, brightness: 0.13 },
  drops: { label: "Raindrops", notes: [1047, 0, 784, 659], beat: 0.24, overtone: 2.5, brightness: 0.18 },
  doorbell: { label: "Doorbell", notes: [740, 0, 554], beat: 0.36, overtone: 2.2, brightness: 0.24 },
  marimba: { label: "Marimba", notes: [523, 659, 784, 659, 523], beat: 0.19, overtone: 4, brightness: 0.22 },
  beacon: { label: "Beacon", notes: [440, 880, 0, 440, 880], beat: 0.25, overtone: 3, brightness: 0.31 },
  temple: { label: "Temple Bell", category: "Spiritual", notes: [392, 523, 0], beat: 0.68, overtone: 2.76, brightness: 0.24 },
  bowl: { label: "Singing Bowl", category: "Spiritual", notes: [262, 262, 0], beat: 0.92, overtone: 2.32, brightness: 0.22 },
  prayer: { label: "Prayer Bells", category: "Spiritual", notes: [587, 0, 784, 0], beat: 0.42, overtone: 2.76, brightness: 0.3 },
  dawn: { label: "Dawn Chime", category: "Spiritual", notes: [330, 392, 523, 659], beat: 0.45, overtone: 2.23, brightness: 0.16 },
  meditation: { label: "Meditation Gong", category: "Spiritual", notes: [196, 294, 196], beat: 0.88, overtone: 3.15, brightness: 0.28 },
  lotus: { label: "Lotus Chime", category: "Spiritual", notes: [294, 370, 494, 587], beat: 0.53, overtone: 2.58, brightness: 0.19 },
  evening: { label: "Evening Bell", category: "Spiritual", notes: [330, 247, 0], beat: 0.79, overtone: 2.87, brightness: 0.18 },
  sweet: { label: "Sweet Melody", category: "Sweet", notes: [523, 659, 784, 659], beat: 0.36, overtone: 2, brightness: 0.07 },
  musicBox: { label: "Music Box", category: "Sweet", notes: [784, 659, 880, 784, 587], beat: 0.27, overtone: 3, brightness: 0.13 },
  lullaby: { label: "Lullaby", category: "Sweet", notes: [392, 440, 523, 440, 392], beat: 0.48, overtone: 2, brightness: 0.04 },
  softKeys: { label: "Soft Keys", category: "Sweet", notes: [349, 523, 440, 659], beat: 0.32, overtone: 2, brightness: 0.11 },
  littleWaltz: { label: "Little Waltz", category: "Sweet", notes: [523, 659, 698, 0, 587, 523], beat: 0.29, overtone: 2, brightness: 0.08 },
  harpDrops: { label: "Harp Drops", category: "Sweet", notes: [698, 587, 523, 440, 523], beat: 0.31, overtone: 3, brightness: 0.1 },
  softBreeze: { label: "Soft Breeze", category: "Sweet", notes: [440, 494, 0, 659, 554], beat: 0.39, overtone: 2, brightness: 0.05 },
  recorded: { label: "Recorded voice" },
} as const;

export type TodoRingtone = keyof typeof TODO_RINGTONES;
export const TODO_RINGTONE_CATEGORIES = ["Spiritual", "Sweet", "Classic"] as const;
export const TODO_RINGTONE_VERSION = "todo-ringtone-v5";
const RINGTONE_SECONDS = 3;
const DEFAULT_RINGTONE: TodoRingtone = "chime";
const listeners = new Set<(value: TodoRingtone) => void>();
const setting = () => new File(Paths.document, "todo-ringtone.txt");
const taskSettings = () => new File(Paths.document, "todo-task-ringtones.json");
const taskListeners = new Set<() => void>();
const recordingPointer = () => new File(Paths.document, "todo-recorded-ringtone.txt");
const recordingListeners = new Set<() => void>();

export function getRecordedRingtone(): File | null {
  try {
    const name = recordingPointer().textSync();
    if (!/^todo-recorded-tone-[\w-]+\.wav$/u.test(name)) return null;
    const file = new File(Paths.document, name);
    return file.exists ? file : null;
  } catch { return null; }
}

export function saveRecordedRingtone(uri: string) {
  const source = new File(uri);
  const name = source.name;
  if (!/^todo-recorded-tone-[\w-]+\.wav$/u.test(name)) throw new Error("Invalid ringtone file");
  const old = getRecordedRingtone();
  const file = new File(Paths.document, name);
  try {
    readPcmWav(source.bytesSync());
    source.moveSync(file);
    recordingPointer().writeSync(name);
  } catch (error) {
    try { if (file.exists) file.delete(); } catch { /* Keep the previous recording. */ }
    throw error;
  }
  try { if (old && old.name !== name) old.delete(); } catch { /* The selected recording was already saved. */ }
  recordingListeners.forEach((listener) => listener());
}

export function onRecordedRingtone(listener: () => void) {
  recordingListeners.add(listener);
  return () => { recordingListeners.delete(listener); };
}

export function getTodoRingtone(): TodoRingtone {
  try {
    const value = setting().textSync();
    if (Object.hasOwn(TODO_RINGTONES, value) && (value !== "recorded" || getRecordedRingtone())) return value as TodoRingtone;
  } catch { /* New install or unavailable storage. */ }
  return DEFAULT_RINGTONE;
}

export function setTodoRingtone(value: TodoRingtone) {
  setting().writeSync(value);
  listeners.forEach((listener) => listener(value));
}

export function onTodoRingtone(listener: (value: TodoRingtone) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function todoRingtoneScope(server: string, accountId?: string) {
  return accountId ? JSON.stringify([server.replace(/\/+$/, ""), accountId]) : "";
}

function readTaskSettings(): Record<string, Record<string, TodoRingtone>> {
  try { return JSON.parse(taskSettings().textSync()) ?? {}; } catch { return {}; }
}

export function getTaskRingtones(scope: string): Record<string, TodoRingtone> {
  return scope ? readTaskSettings()[scope] ?? {} : {};
}

export function setTaskRingtone(scope: string, taskId: string, ringtone: TodoRingtone | null) {
  if (!scope) return;
  const all = readTaskSettings();
  const tasks = all[scope] ?? {};
  if (ringtone === (tasks[taskId] ?? null)) return;
  if (ringtone) tasks[taskId] = ringtone;
  else delete tasks[taskId];
  if (Object.keys(tasks).length) all[scope] = tasks;
  else delete all[scope];
  taskSettings().writeSync(JSON.stringify(all));
  taskListeners.forEach((listener) => listener());
}

export function onTaskRingtones(listener: () => void) {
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

/** Make a PCM WAV for the OS to play even when the app is closed. */
export function todoRingtoneWav(ringtone: TodoRingtone, speech?: Uint8Array, recorded?: Uint8Array): Uint8Array {
  const recording = ringtone === "recorded" && recorded ? readPcmWav(recorded) : null;
  if (ringtone === "recorded" && !recording) throw new Error("No recorded ringtone");
  const title = speech ? readPcmWav(speech) : null;
  const sampleRate = title?.sampleRate ?? recording?.sampleRate ?? 24_000;
  const channels = title?.channels ?? recording?.channels ?? 1;
  const samples = title?.samples ?? new Uint8Array();
  const sourceFrames = recording ? recording.samples.length / (recording.channels * 2) : 0;
  const ringtoneFrames = recording
    ? Math.max(1, Math.round(sourceFrames * sampleRate / recording.sampleRate))
    : RINGTONE_SECONDS * sampleRate;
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
  if (recording) {
    const pcm = new DataView(recording.samples.buffer, recording.samples.byteOffset, recording.samples.byteLength);
    for (let frame = 0; frame < ringtoneFrames; frame++) {
      const position = frame * recording.sampleRate / sampleRate;
      const at = Math.floor(position);
      if (at >= sourceFrames) break;
      const next = Math.min(at + 1, sourceFrames - 1);
      const mix = position - at;
      for (let channel = 0; channel < channels; channel++) {
        const sourceChannel = Math.min(channel, recording.channels - 1);
        const before = pcm.getInt16((at * recording.channels + sourceChannel) * 2, true);
        const after = pcm.getInt16((next * recording.channels + sourceChannel) * 2, true);
        wav.setInt16(offset, before + (after - before) * mix, true);
        offset += 2;
      }
    }
    return bytes;
  }

  const tone = TODO_RINGTONES[ringtone];
  if (!("notes" in tone)) throw new Error("No ringtone audio");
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
