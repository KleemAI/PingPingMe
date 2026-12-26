// The assignment stays on the sender's calendar date, including for receivers in a different time zone.
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function taskChatDate(card: { dueDate?: string; dueTime?: string; tzOffset: number }) {
  if (!card.dueDate) return "No due date";
  const [year, month, day] = card.dueDate.split("-").map(Number);
  const date = `${day} ${months[month - 1]} ${year}`;
  if (!card.dueTime) return `${date} · All day`;
  const [hour, minute] = card.dueTime.split(":");
  const clock = `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? "AM" : "PM"}`;
  const offset = Math.abs(card.tzOffset);
  const zone = new Date(year, month - 1, day, Number(hour), Number(minute)).getTimezoneOffset() === card.tzOffset
    ? "" : ` UTC${card.tzOffset > 0 ? "−" : "+"}${Math.floor(offset / 60)}:${String(offset % 60).padStart(2, "0")}`;
  return `${date} · ${clock}${zone}`;
}

const labels = { pending: "Pending", accepted: "Accepted", declined: "Declined", withdrawn: "Withdrawn" };
export function taskStatus(card: { status: keyof typeof labels; automatic?: boolean }) {
  return card.status === "accepted" && card.automatic ? "Auto-accepted" : labels[card.status];
}
export const taskConsent = "Accepting also approves future to-dos from this person. Turn it off in the chat menu anytime.";
export const taskRevokePrompt = {
  title: "Turn off automatic acceptance?",
  message: "You’ll be asked to accept the next to-do from this person. Your existing to-dos will stay in your list.",
  ok: "Turn off",
};
