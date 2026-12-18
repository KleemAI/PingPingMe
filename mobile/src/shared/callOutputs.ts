export const outputOptions = [
  { id: "speaker", label: "Speaker", shortLabel: "Speaker", icon: "volume-high" },
  { id: "headset", label: "Wired earphones", shortLabel: "Earphones", icon: "headset" },
  { id: "bluetooth", label: "Bluetooth", shortLabel: "Bluetooth", icon: "bluetooth" },
  { id: "earpiece", label: "Phone earpiece", shortLabel: "Earpiece", icon: "phone-portrait-outline" },
] as const;

export type CallOutput = typeof outputOptions[number]["id"];

export function availableOutputs(devices: string[]) {
  return outputOptions.filter(option => devices.includes(option.id));
}

export function defaultOutput(devices: string[], video: boolean): CallOutput | undefined {
  const priority: CallOutput[] = video
    ? ["speaker", "bluetooth", "headset", "earpiece"]
    : ["bluetooth", "headset", "earpiece", "speaker"];
  return priority.find(id => devices.includes(id));
}
