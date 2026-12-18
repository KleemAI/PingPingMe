/** One idle timer per call, independent of the call duration and speaker updates. */
export function createVideoControls() {
  let visible = true;
  let enabled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  function show(value: boolean) {
    clearTimeout(timer);
    if (value !== visible) {
      visible = value;
      listeners.forEach(listener => listener());
    }
    if (enabled && visible) timer = setTimeout(() => show(false), 4000);
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => visible,
    run(active: boolean) {
      enabled = active;
      show(true);
      return () => { enabled = false; clearTimeout(timer); };
    },
    toggle() { if (enabled) show(!visible); },
    reset() { if (enabled) show(true); },
  };
}
