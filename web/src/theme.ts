import { useCallback, useEffect, useRef, useState } from "react";
import { applyTheme, type Theme } from "./components/themeScript";

export type { Theme };

/** The key the choice is kept under; the pre-paint script in index.html uses it too. */
const THEME_KEY = "kestrel.theme";
const order: Theme[] = ["system", "light", "dark"];

function stored(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

/**
 * The theme choice, applied and saved here so that the More menu, the phone's More screen and the command menu's "Switch
 * Theme" stay in step, whichever of them is shown.
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(stored);
  const first = useRef(true);
  // Nothing changes on mount: the page was painted with the saved choice. After that a pick applies and is kept.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage is blocked: the choice lasts as long as the page.
    }
  }, [theme]);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (theme !== "system" || !query) return;
    const follow = () => applyTheme("system");
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [theme]);
  const cycle = useCallback(
    () => setTheme((t) => order[(order.indexOf(t) + 1) % order.length]),
    [],
  );
  return { theme, setTheme, cycle };
}
