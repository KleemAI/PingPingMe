import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Appearance, Platform, useColorScheme } from "react-native";
import { storage } from "./storage";

import { light, dark } from "../shared/palette.json";

export type Colors = typeof light;

/** Use on the outermost screen surface so the gradient stays fixed on scroll. */
export function screenSurface(c: Colors, fallback = c.screen) {
  return { backgroundColor: fallback, backgroundImage: c.backdrop === "none" ? undefined : c.backdrop };
}

export type ThemePref = "system" | "light" | "dark";

const ThemeCtx = createContext<{ pref: ThemePref; setPref: (p: ThemePref) => void }>({ pref: "system", setPref: () => {} });

/** Remembers the user's Light / Dark / System choice on the device. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>("system");
  function apply(p: ThemePref) {
    setPrefState(p);
    // also switch native UI (keyboards, alerts, date pickers) on iOS/Android
    if (Platform.OS !== "web") { try { Appearance.setColorScheme(p === "system" ? "unspecified" : p); } catch {} }
  }
  useEffect(() => {
    storage.get("bm_theme").then((v) => { if (v === "light" || v === "dark" || v === "system") apply(v); }).catch(() => {});
  }, []);
  const setPref = useCallback((p: ThemePref) => { apply(p); storage.set("bm_theme", p).catch(() => {}); }, []);
  return <ThemeCtx.Provider value={{ pref, setPref }}>{children}</ThemeCtx.Provider>;
}

export function useTheme() {
  const system = useColorScheme();
  const { pref, setPref } = useContext(ThemeCtx);
  const isDark = pref === "system" ? system === "dark" : pref === "dark";
  return {
    c: isDark ? dark : light,
    dark: isDark,
    pref,
    setPref,
    toggle: () => setPref(isDark ? "light" : "dark"),
    tone: (t: Tone) => (isDark ? TONES_DARK[t] : TONES[t]),
  };
}

export const TONES = {
  gray: { bg: "rgba(100,116,139,0.14)", fg: "#64748b" },
  blue: { bg: "rgba(14,165,233,0.14)", fg: "#0284c7" },
  amber: { bg: "rgba(245,158,11,0.16)", fg: "#b45309" },
  green: { bg: "rgba(16,185,129,0.16)", fg: "#047857" },
  red: { bg: "rgba(244,63,94,0.15)", fg: "#e11d48" },
  violet: { bg: "rgba(139,92,246,0.15)", fg: "#7c3aed" },
  teal: { bg: "rgba(20,184,166,0.16)", fg: "#0f766e" },
} as const;
export type Tone = keyof typeof TONES;

// brighter text on dark backgrounds so status pills stay readable
const TONES_DARK: Record<Tone, { bg: string; fg: string }> = {
  gray: { bg: "rgba(148,163,184,0.18)", fg: "#cbd5e1" },
  blue: { bg: "rgba(56,189,248,0.18)", fg: "#7dd3fc" },
  amber: { bg: "rgba(251,191,36,0.18)", fg: "#fcd34d" },
  green: { bg: "rgba(52,211,153,0.18)", fg: "#6ee7b7" },
  red: { bg: "rgba(251,113,133,0.2)", fg: "#fda4af" },
  violet: { bg: "rgba(167,139,250,0.2)", fg: "#c4b5fd" },
  teal: { bg: "rgba(45,212,191,0.18)", fg: "#5eead4" },
};
