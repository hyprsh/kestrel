// The theme on <html>: the class and color-scheme of the choice, with System following the OS. `themeScript` is the same
// code as an inline script, so that a reload never paints the wrong theme first. No imports: vite.config.ts reads this.
export type Theme = "system" | "light" | "dark";

/** Serialised into the page by `themeScript`, so it must use nothing outside its own body. */
export function applyTheme(choice: string) {
  const dark =
    choice === "dark" ||
    (choice !== "light" &&
      !!window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.classList.remove(dark ? "light" : "dark");
  root.classList.add(dark ? "dark" : "light");
  root.style.colorScheme = dark ? "dark" : "light";
}

export function themeScript(storageKey: string) {
  const key = JSON.stringify(storageKey).replace(/</g, "\\u003c");
  return `(function(){try{var apply=${applyTheme.toString()};var v=null;try{v=window.localStorage.getItem(${key})}catch(e){}apply(v)}catch(e){}})()`;
}
