// Opt in only on the USB development build. Never log URLs, query strings,
// tokens, request bodies, user IDs or response content.
const enabled = process.env.EXPO_PUBLIC_APP_ENV === "development"
  && process.env.EXPO_PUBLIC_STARTUP_TIMING === "1";
const zero = performance.now();
const elapsed = () => Math.round(performance.now() - zero);
const seen = new Set<string>();
function write(line: string) {
  const log = (globalThis as { nativeLoggingHook?: (text: string, level: number) => void }).nativeLoggingHook;
  if (log) log("PPM_PERF " + line, 1);
  else console.info("PPM_PERF " + line);
}
export function mark(label: "begin" | "socketReady" | "stateParsed" | "rows" | "cacheHit" | "cacheSaved") {
  if (!enabled || seen.has(label)) return;
  seen.add(label);
  write(label + " " + elapsed());
}
if (enabled) {
  mark("begin");
  const original = globalThis.fetch;
  let count = 0;
  const timed: typeof fetch = async (input, options) => {
    const route = String(input).split("?")[0].split("/api/v1/")[1];
    const start = elapsed();
    if (!route || start > 16000) return Reflect.apply(original, globalThis, [input, options]);
    const path = /^(state|people|calls\/active|push\/register|e2e\/(keys|device|me)|actions)$/.test(route) ? route : "other";
    const tag = [++count, options?.method ?? "GET", path].join(" ");
    let status = 0;
    try {
      const response = await Reflect.apply(original, globalThis, [input, options]);
      status = response.status;
      return response;
    } finally { write([tag, status, start, elapsed() - start].join(" ")); }
  };
  globalThis.fetch = timed;
  setTimeout(() => { if (globalThis.fetch === timed) globalThis.fetch = original; }, 17000);
}
