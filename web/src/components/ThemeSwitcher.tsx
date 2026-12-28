// System, light or dark: three radios, or one button that cycles through them.
import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";
import { applyTheme, type Theme } from "./themeScript";
import { Tooltip } from "./Tooltip";

const options = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

type Props = {
  variant: "cycle" | "radios";
  storageKey: string;
  value: Theme;
  onChange: (theme: Theme) => void;
  tooltipPosition?: "right";
};

export function ThemeSwitcher({
  variant,
  storageKey,
  value,
  onChange,
  tooltipPosition,
}: Props) {
  const name = `theme-${useId()}`;
  const first = useRef(true);
  // Nothing changes on mount: the page was painted with the saved choice. After that a pick applies and is kept.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    applyTheme(value);
    try {
      localStorage.setItem(storageKey, value);
    } catch {
      // Storage is blocked: the choice lasts as long as the page.
    }
  }, [value, storageKey]);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (value !== "system" || !query) return;
    const follow = () => applyTheme("system");
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [value]);

  if (variant === "cycle") {
    const at = Math.max(
      0,
      options.findIndex((o) => o.value === value),
    );
    const { label, Icon } = options[at];
    return (
      <Tooltip text={`Theme: ${label}`} position={tooltipPosition}>
        <Button
          variant="tertiary"
          svgOnly
          aria-label={`Theme: ${label}`}
          onClick={() => onChange(options[(at + 1) % options.length].value)}
        >
          <Icon aria-hidden />
        </Button>
      </Tooltip>
    );
  }
  return (
    <fieldset className="m-0 inline-flex min-w-0 shrink-0 items-center rounded-full border p-0">
      <legend className="sr-only">Theme</legend>
      {options.map(({ value: v, label, Icon }) => (
        <span key={v} className="relative flex">
          <input
            type="radio"
            id={`${name}-${v}`}
            name={name}
            value={v}
            checked={value === v}
            onChange={() => onChange(v)}
            className="peer pointer-events-none absolute inset-0 m-0 size-full opacity-0"
          />
          <label
            htmlFor={`${name}-${v}`}
            title={label}
            className={cn(
              "inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-ring hover:text-foreground",
              "peer-checked:bg-muted peer-checked:text-foreground peer-focus-visible:outline-2",
            )}
          >
            <Icon aria-hidden className="size-4" />
            <span className="sr-only">{label}</span>
          </label>
        </span>
      ))}
    </fieldset>
  );
}
