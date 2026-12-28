// Whether the desktop's sidebar is unfolded. Below 1024px it folds to icons, as there is no room beside a screen's own
// columns; unfolding it there lasts until the width changes. Wider, the choice is kept.
import { useCallback, useState, useSyncExternalStore } from "react";

const NARROW = "(max-width: 1023.98px)";
const KEY = "kestrel.sidebar";

const media = () =>
  typeof window.matchMedia === "function" ? window.matchMedia(NARROW) : null;

function keptOpen() {
  try {
    return localStorage.getItem(KEY) !== "folded";
  } catch {
    return true;
  }
}

export function useSidebarOpen() {
  const narrow = useSyncExternalStore(
    (notify) => {
      const m = media();
      m?.addEventListener("change", notify);
      return () => m?.removeEventListener("change", notify);
    },
    () => media()?.matches ?? false,
  );
  const [open, setOpen] = useState(() => !narrow && keptOpen());
  // Crossing 1024px starts over: folded below it, the kept choice above.
  const [wasNarrow, setWasNarrow] = useState(narrow);
  if (wasNarrow !== narrow) {
    setWasNarrow(narrow);
    setOpen(!narrow && keptOpen());
  }
  const choose = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (narrow) return;
      try {
        localStorage.setItem(KEY, next ? "open" : "folded");
      } catch {
        // Storage is blocked: the choice lasts as long as the page.
      }
    },
    [narrow],
  );
  return [open, choose] as const;
}
