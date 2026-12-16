"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

export default function ThemePicker({ expanded = false, quickToggle = false }: { expanded?: boolean; quickToggle?: boolean }) {
  const [mode, setMode] = useState("system");
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      let stored = null;
      try { stored = localStorage.getItem("bm-dark"); } catch {}
      const value = stored === "1" ? "dark" : stored === "0" ? "light" : "system";
      setMode(value);
      setDark(value === "system" ? system.matches : value === "dark");
      document.documentElement.classList.toggle("dark", value === "system" ? system.matches : value === "dark");
    };
    sync();
    system.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    window.addEventListener("themechange", sync);
    return () => {
      system.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener("themechange", sync);
    };
  }, []);
  function choose(value: string) {
    setMode(value);
    setDark(value === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : value === "dark");
    document.documentElement.classList.toggle("dark", value === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : value === "dark");
    try {
      if (value === "system") localStorage.removeItem("bm-dark");
      else localStorage.setItem("bm-dark", value === "dark" ? "1" : "0");
    } catch { return; }
    window.dispatchEvent(new Event("themechange"));
  }

  if (quickToggle) {
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    return <button type="button" aria-label={label} title={label} onClick={() => choose(dark ? "light" : "dark")}
      className="grid size-11 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--hover)]">
      {dark ? <Sun size={21} /> : <Moon size={21} />}
    </button>;
  }

  const options = [
    { value: "system", label: "System", Icon: Monitor },
    { value: "light", label: "Light", Icon: Sun },
    { value: "dark", label: "Dark", Icon: Moon },
  ];
  if (expanded) return (
    <div role="group" aria-label="Theme" className="flex rounded-full border border-[var(--border)] bg-[var(--panel)] p-1 shadow-sm">
      {options.map(({ value, label, Icon }) => (
        <button type="button" key={value} aria-label={label} title={label} aria-pressed={mode === value} onClick={() => choose(value)}
          className="grid size-11 place-items-center rounded-full hover:bg-[var(--hover)] aria-pressed:bg-[var(--primary)] aria-pressed:text-[var(--on-primary)]">
          <Icon size={19} aria-hidden />
        </button>
      ))}
    </div>
  );

  const Icon = options.find(item => item.value === mode)?.Icon ?? Monitor;
  return (
    <label title="Theme" className="relative grid size-11 shrink-0 place-items-center rounded-full hover:bg-[var(--hover)] focus-within:ring-2">
      <Icon size={19} aria-hidden />
      <select aria-label="Theme" value={mode} className="absolute inset-0 w-full cursor-pointer opacity-0" onChange={e => choose(e.target.value)}>
        {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  );
}
