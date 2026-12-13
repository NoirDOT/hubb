import { useState, useEffect } from "react";

// The one theme source for the whole app. The saved choice lives under
// "qm-theme"; with no saved choice we follow the device's dark/light setting.
// layout.tsx runs the same rule in a tiny pre-paint script, so the first
// paint already has the right mode and this hook never disagrees with it.
const THEME_KEY = "qm-theme";

function initialTheme(): "light" | "dark" {
  if (typeof window === "undefined") return "dark";
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === "dark" || stored === "light") return stored;
  } catch {
    // Storage unavailable — fall through to the device setting.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function useTheme() {
  const [theme, setTheme] = useState<"light" | "dark">(initialTheme);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage unavailable — the mode still applies for this visit.
    }
  }, [theme]);

  const toggle = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  return { theme, toggle };
}
