export type TypingChat = { kind: "pm" | "group"; id: string };
export type TypingSocket = { connected: boolean; emit: (event: string, body: unknown) => unknown };

const SEND_EVERY = 3000, IDLE_STOP = 5000;

// Only active composers can resume on authenticated reconnect. Never queue message text.
export function createTypingChannel() {
  let socket: TypingSocket | null = null;
  const active = new Set<() => void>();

  function connect(ready: TypingSocket | null) {
    socket = ready;
    if (ready) for (const resume of active) resume();
  }

  function createSender() {
    let chat: TypingChat | undefined;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let expires = 0;
    let sentAt: number | undefined;

    function resume() {
      if (!chat || !socket?.connected || Date.now() >= expires) return;
      socket.emit("typing", { kind: chat.kind, id: chat.id, on: true });
      sentAt = Date.now();
    }

    function stop() {
      active.delete(resume);
      clearTimeout(idle);
      if (sentAt !== undefined && chat && socket?.connected) {
        socket.emit("typing", { kind: chat.kind, id: chat.id, on: false });
      }
      sentAt = undefined;
      chat = undefined;
    }

    function edit(target: TypingChat) {
      if (chat && (chat.kind !== target.kind || chat.id !== target.id)) stop();
      chat = target;
      active.add(resume);
      const now = Date.now();
      expires = now + IDLE_STOP;
      if (sentAt === undefined || now - sentAt >= SEND_EVERY) resume();
      clearTimeout(idle);
      idle = setTimeout(stop, IDLE_STOP);
    }

    return { edit, stop };
  }

  return { connect, createSender };
}
