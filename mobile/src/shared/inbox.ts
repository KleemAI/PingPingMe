/** The store keeps messages in display order. Keep the latest non-reseller preview per conversation. */
export function indexMessages<M extends { conversationId?: string; audience?: string; status?: string }>(messages: readonly M[]) {
  const latest = new Map<string, M>();
  const failedIds = new Set<string>();
  for (const message of messages) {
    if (!message.conversationId) continue;
    if (message.audience !== "reseller") latest.set(message.conversationId, message);
    if (message.status === "failed") failedIds.add(message.conversationId);
  }
  return { latest, failedIds };
}
