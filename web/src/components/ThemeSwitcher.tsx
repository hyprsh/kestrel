// System, light or dark, as three radios.
import { Monitor, Moon, Sun } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";
import type { Theme } from "./themeScript";

const options = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

type Props = { value: Theme; onChange: (theme: Theme) => void };

export function ThemeSwitcher({ value, onChange }: Props) {
  const name = `theme-${useId()}`;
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
