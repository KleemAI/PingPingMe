/** Same rules as the server (backend/src/users/username.ts): checked here first so obviously wrong names cost no request. */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.]*$/;

export function matchesChatUsername(raw: string, username?: string): boolean {
  const query = raw.trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9_.]{2,30}$/.test(query) && !!username?.toLowerCase().includes(query);
}

/** "@Orange " → "Orange"; drops characters a username can't have. */
export const tidyUsername = (v: string) => v.trim().replace(/^@+/, "").replace(/[^A-Za-z0-9_.]/g, "").slice(0, USERNAME_MAX);

/** null when well-formed, else what's wrong. (Reserved names and who has it are checked by the server.) */
export function usernameProblem(u: string): string | null {
  if (u.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters`;
  if (u.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters`;
  if (!USERNAME_RE.test(u)) return /^[_.]/.test(u) ? "Start with a letter or a number" : "Only letters, numbers, _ and .";
  if (u.includes("..")) return "No two dots in a row";
  if (u.endsWith(".")) return "Can't end with a dot";
  return null;
}
