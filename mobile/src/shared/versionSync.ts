/**
 * A write response and the socket can announce the same database version in either order.
 * Share the work for that version. If another write lands during a fetch, only fetch again
 * when the response did not already cover it. Failed reads can retry on the next event or poll.
 */
export function createVersionSync(current: () => number, refresh: (target: number) => Promise<void>) {
  let requested = 0;
  let pending: Promise<void> | undefined;

  async function drain() {
    try {
      while (current() < requested) {
        const target = requested;
        await refresh(target);
        if (target === requested) break;
      }
    } finally {
      pending = undefined;
    }
  }

  return (target: number) => {
    if (target <= current()) return Promise.resolve();
    requested = Math.max(requested, target);
    return pending ??= Promise.resolve().then(drain);
  };
}
