export const extensionHours = [2, 48] as const;
export type ExtensionHours = (typeof extensionHours)[number];

export const extensionLabel = (hours: ExtensionHours) => hours === 2 ? "2 hours" : "2 days";

export function paymentDeadline(expiresAt: number) {
  return new Date(expiresAt).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true,
  });
}

export function extensionPrompt(expiresAt: number, hours: ExtensionHours) {
  const deadline = paymentDeadline(expiresAt + hours * 3_600_000);
  return {
    title: `Extend payment by ${extensionLabel(hours)}?`,
    message: `The buyer will have until ${deadline} to pay. You can only extend this order once.`,
    ok: "Extend time",
    cancel: "Back",
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

export function paymentCountdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const clock = `${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
  if (days) return `${days}d ${pad(hours)}:${clock}`;
  return hours ? `${hours}:${clock}` : clock;
}
