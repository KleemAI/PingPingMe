/** Device-only movement exercise. The server never accepts it as identity proof. */
export const steps = {
  ready: "Show just your face. Blink and turn your head when asked. Video stays on this device. Submit your files within 30 minutes.",
  no_face: "No face detected. Move into good light and face the camera.",
  multiple: "More than one face detected. Try again with only you in the frame.",
  motion: "We couldn’t confirm the movements. Blink slowly and follow the arrow.",
  passed: "You completed the blink and head turn. Your products stay private until seller approval.",
};
export type CameraStatus = keyof typeof steps;
export const problem = {
  denied: "Allow camera access for pingpingme and try again.",
  unavailable: "The camera isn’t available. Close other camera apps and try again.",
  unsupported: "Use a device with a camera and a secure connection.",
  model: "Couldn’t load face detection. Check your connection and try again.",
  failed: "Couldn’t load the camera check. Check your connection and try again.",
};

// Remote camera pages must use the HTTPS origin chosen at build time.
export function trustedReviewServer(server: string, configured: string) {
  try {
    const url = new URL(server);
    return url.protocol === "https:" && !url.username && !url.password &&
      url.pathname === "/" && !url.search && !url.hash && url.origin === configured.replace(/\/$/, "");
  } catch { return false; }
}

export function cameraURL(server: string, attempt: string, configured = "") {
  if (!/^(left|right)-[a-f0-9-]{36}$/.test(attempt)) return "";
  try {
    const { hostname, origin, protocol } = new URL(server);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(hostname) && ["http:", "https:"].includes(protocol);
    if (!local && !trustedReviewServer(server, configured)) return "";
    return origin + "/p2p-camera/#" + attempt;
  } catch { return ""; }
}

// Android's WebMessageListener reports just sourceOrigin. The legacy bridge
// and iOS can send the page URL. Navigation still permits only the camera page.
export function cameraSourceMatches(source: string, expected: string) {
  if (!source || !expected) return false;
  const origin = new URL(expected).origin;
  return source === origin || source === origin + "/" ||
    source === expected || source === expected.split("#")[0];
}

export function readCameraMessage(raw: unknown, attempt: string) {
  const prefix = "seller-camera:" + attempt + ":";
  if (!attempt || typeof raw !== "string" || !raw.startsWith(prefix)) return;
  const value = raw.slice(prefix.length);
  if (value === "cancel") return { cancel: true };
  if (Object.prototype.hasOwnProperty.call(problem, value)) return { error: problem[value as keyof typeof problem] };
  if (value !== "ready" && Object.prototype.hasOwnProperty.call(steps, value)) return { result: value };
}

export function cameraCard(status: CameraStatus) {
  const passed = status === "passed";
  return {
    label: "Seller verification · Camera test",
    title: passed ? "Face check passed" : status === "ready" ? "Live face check" : "Face check incomplete",
    detail: steps[status],
    action: passed ? "Reset camera test" : status === "ready" ? "Start camera check" : "Try again",
    step: passed ? "reset" : "begin",
  };
}
