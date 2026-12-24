import type { P2PState } from "../lib/p2p-types";

// Both clients refresh the server count at midnight IST, regardless of device time zone.
export const cancellationDay = (now: number) => Math.floor((now + 330 * 60_000) / 86_400_000);

export function pauseMessage(until: number | "admin") {
  if (until === "admin") return "An admin has suspended your P2P access. You can still use the rest of the app. Contact support to restore P2P.";
  const resume = new Date(until).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  });
  return `You cancelled 6 orders in one day. You can use P2P again on ${resume}. The rest of the app is available.`;
}

export const countInfo = "Only orders you cancel count, as a buyer or seller. Resets at midnight IST.";

export function cancellationLimit({ today, limit, nextBlockHours }: P2PState["cancellations"]) {
  const duration = nextBlockHours === 24 ? "24 hours" : `${nextBlockHours / 24} days`;
  const nearLimit = today === limit - 1;
  return {
    count: `${today} of ${limit}`,
    nearLimit,
    message: nearLimit
      ? `If you cancel now, P2P will pause for ${duration}.`
      : `P2P pauses for ${duration} after ${limit} cancellations in a day.`,
  };
}

export const cancellationPrompt = {
  title: "Cancel this order?",
  keep: "Keep order",
  cancel: "Cancel order",
};
