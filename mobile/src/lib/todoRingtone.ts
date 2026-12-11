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
  temple: { label: "Temple Bell", category: "Spiritual" },
  bowl: { label: "Singing Bowl", category: "Spiritual" },
  prayer: { label: "Prayer Bells", category: "Spiritual" },
  dawn: { label: "Dawn Chime", category: "Spiritual" },
  meditation: { label: "Meditation Gong", category: "Spiritual" },
  lotus: { label: "Lotus Chime", category: "Spiritual" },
  evening: { label: "Evening Bell", category: "Spiritual" },
  sweet: { label: "Sweet Melody", category: "Sweet", notes: [523, 659, 784, 659], beat: 0.36, overtone: 2, brightness: 0.07 },
  nylonGuitar: { label: "Nylon Guitar", category: "Sweet" },
  fingerpickedGuitar: { label: "Fingerpicked Guitar", category: "Sweet" },
  acousticStrum: { label: "Acoustic Strum", category: "Sweet" },
} as const;

export type TodoRingtone = keyof typeof TODO_RINGTONES;
export const TODO_RINGTONE_CATEGORIES = ["Spiritual", "Sweet", "Classic"] as const;
export const TODO_RINGTONE_VERSION = "todo-ringtone-v7";
const RINGTONE_SECONDS = 3;
const DEFAULT_RINGTONE: TodoRingtone = "chime";
const listeners = new Set<(value: TodoRingtone) => void>();
const setting = () => new File(Paths.document, "todo-ringtone.txt");
const taskSettings = () => new File(Paths.document, "todo-task-ringtones.json");
const taskListeners = new Set<() => void>();

type TaskReminderSettings = { ringtone?: TodoRingtone | null; speakTitle?: boolean };

function isTodoRingtone(value: unknown): value is TodoRingtone {
  return typeof value === "string" && Object.hasOwn(TODO_RINGTONES, value);
}

export function getTodoRingtone(): TodoRingtone {
  try {
    const value = setting().textSync();
    if (isTodoRingtone(value)) return value;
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

function readTaskSettings(): Record<string, Record<string, unknown>> {
  try { return JSON.parse(taskSettings().textSync()) ?? {}; } catch { return {}; }
}

export function getTaskReminderSettings(scope: string): Record<string, TaskReminderSettings> {
  const tasks = scope ? readTaskSettings()[scope] : undefined;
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

type ResonantRingtone = {
  strikes: readonly (readonly [start: number, frequency: number, level: number])[];
  modes: readonly (readonly [frequencyRatio: number, level: number, decay: number])[];
  attack: number;
  tremolo?: readonly [frequency: number, depth: number];
};

// Resonant instruments have independent strike or pluck times and decay rates for each overtone.
const resonantRingtones = {
  temple: {
    strikes: [[0, 554, 1], [0.39, 554, 0.72], [1.42, 554, 1]],
    modes: [[1, 0.49, 0.48], [2.76, 0.35, 0.39], [5.4, 0.2, 0.16], [8.9, 0.09, 0.045]], attack: 0.003,
  },
  bowl: {
    strikes: [[0, 375, 1]],
    modes: [[1, 0.54, 3.1], [1.009, 0.16, 2.8], [2.68, 0.2, 2.2]], attack: 0.65, tremolo: [3, 0.48],
  },
  prayer: {
    strikes: [[0, 1480, 1], [0.12, 1760, 0.87], [0.24, 1480, 0.92], [0.36, 2093, 0.84], [1.28, 1760, 0.92], [1.4, 2093, 1]],
    modes: [[1, 0.52, 0.13], [2.43, 0.27, 0.065], [3.62, 0.18, 0.042]], attack: 0.004,
  },
  dawn: {
    strikes: [[0, 494, 0.81], [0.55, 659, 0.87], [1.12, 988, 1]],
    modes: [[1, 0.73, 0.65], [2, 0.12, 0.45], [3, 0.07, 0.38]], attack: 0.2,
  },
  meditation: {
    strikes: [[0, 131, 1]],
    modes: [[1, 0.36, 1.74], [2.13, 0.36, 1.3], [3.18, 0.23, 1.1], [6.7, 0.31, 0.39], [9.4, 0.16, 0.15]], attack: 0.018,
  },
  lotus: {
    strikes: [[0, 660, 1], [0.18, 494, 0.72], [0.8, 587, 1], [0.98, 440, 0.72], [1.72, 392, 1]],
    modes: [[1, 0.7, 0.18], [2, 0.15, 0.095], [3, 0.12, 0.06]], attack: 0.009,
  },
  evening: {
    strikes: [[0, 330, 1], [1.64, 220, 0.64]],
    modes: [[1, 0.6, 0.86], [1.5, 0.28, 0.74], [2, 0.12, 0.22]], attack: 0.055,
  },
  nylonGuitar: {
    strikes: [[0, 330, 1], [0.29, 392, 0.92], [0.58, 440, 0.88], [0.97, 523, 0.94], [1.5, 392, 0.83], [1.94, 330, 0.93]],
    modes: [[1, 0.6, 0.38], [2, 0.23, 0.22], [3, 0.11, 0.13], [4, 0.06, 0.075], [5, 0.04, 0.042]], attack: 0.006,
  },
  fingerpickedGuitar: {
    strikes: [[0, 147, 0.85], [0.19, 294, 0.86], [0.39, 370, 0.82], [0.57, 440, 0.87], [0.86, 196, 0.78],
      [1.08, 392, 0.83], [1.28, 494, 0.89], [1.51, 294, 0.79], [1.78, 370, 0.88], [2.01, 440, 0.87]],
    modes: [[1, 0.48, 0.41], [2, 0.29, 0.24], [3, 0.17, 0.12], [4, 0.11, 0.08], [6, 0.08, 0.052], [9, 0.045, 0.024]], attack: 0.003,
  },
  acousticStrum: {
    strikes: [[0, 196, 0.51], [0.025, 247, 0.45], [0.05, 294, 0.47], [0.074, 392, 0.54],
      [0.52, 392, 0.31], [0.542, 294, 0.29], [0.562, 247, 0.28], [0.583, 196, 0.25],
      [1.08, 131, 0.46], [1.103, 196, 0.41], [1.127, 262, 0.44], [1.15, 330, 0.53],
      [1.8, 147, 0.47], [1.827, 220, 0.46], [1.852, 294, 0.46], [1.88, 370, 0.55]],
    modes: [[1, 0.56, 0.56], [2, 0.25, 0.23], [3, 0.13, 0.12], [4, 0.075, 0.062], [7, 0.05, 0.034]], attack: 0.004,
  },
} satisfies Record<{ [K in TodoRingtone]: (typeof TODO_RINGTONES)[K] extends { notes: readonly number[] } ? never : K }[TodoRingtone], ResonantRingtone>;

function renderResonantRingtone(tone: ResonantRingtone, sampleRate: number, frames: number) {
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
  if (tone.tremolo) {
    const [frequency, depth] = tone.tremolo;
    const phaseStep = (2 * Math.PI * frequency) / sampleRate;
    for (let frame = 0; frame < frames; frame++) out[frame] *= 1 - depth * (1 - Math.cos(frame * phaseStep)) / 2;
  }
  return out;
}

/** Make a PCM WAV for the OS to play even when the app is closed. */
export function todoRingtoneWav(ringtone: TodoRingtone, speech?: Uint8Array): Uint8Array {
  const title = speech ? readPcmWav(speech) : null;
  const sampleRate = title?.sampleRate ?? 24_000;
  const channels = title?.channels ?? 1;
  const samples = title?.samples ?? new Uint8Array();
  const ringtoneFrames = RINGTONE_SECONDS * sampleRate;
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
  const tone = TODO_RINGTONES[ringtone];
  if (!("notes" in tone)) {
    const rendered = renderResonantRingtone(resonantRingtones[ringtone as keyof typeof resonantRingtones], sampleRate, ringtoneFrames);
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
