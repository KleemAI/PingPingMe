type Toast = (message: string, kind?: "ok" | "error") => void;
type Receipt = { status: "accepted" | "failed" | "none" };

export function reportInvitation(result: unknown, toast: Toast) {
  if ((result as Receipt | null)?.status === "accepted") toast("Mail server accepted the invitation");
  else toast("Invitation not sent. Use Resend invitation in the chat menu.", "error");
}

export function createdContact(result: unknown, toast: Toast) {
  if (typeof result === "string") {
    toast("Contact added");
    return result;
  }
  const receipt = result as { conversationId: string; delivery: Receipt } | null;
  if (!receipt?.conversationId) return;
  if (receipt.delivery.status === "none") toast("Contact added");
  else reportInvitation(receipt.delivery, toast);
  return receipt.conversationId;
}
