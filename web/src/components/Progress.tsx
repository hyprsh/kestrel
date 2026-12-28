// A bar of how far something is, in the look of shadcn's Progress. With `segments` it shows how a total splits.
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Tooltip } from "./Tooltip";

const tones = {
  default: "bg-primary",
  success: "bg-blue-600 dark:bg-blue-500",
  warning: "bg-amber-500",
  error: "bg-destructive",
};

type Segment = {
  value: number;
  className: string;
  ariaLabel: string;
  tooltip: ReactNode;
};

type Props = {
  value?: number;
  max?: number;
  type?: keyof typeof tones;
  height?: number;
  "aria-label": string;
  className?: string;
  segments?: Segment[];
};

export function Progress({
  value = 0,
  max = 100,
  type = "default",
  height = 10,
  className,
  segments,
  "aria-label": label,
}: Props) {
  if (segments)
    return (
      <Segments
        segments={segments.filter((s) => s.value > 0)}
        max={max}
        height={height}
        label={label}
        className={className}
      />
    );
  const now = Math.max(0, Math.min(max, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={now}
      aria-valuetext={`${Math.round((now / max) * 100)}%`}
      className={cn(
        "w-full min-w-0 overflow-hidden rounded-full bg-muted",
        className,
      )}
      style={{ height }}
    >
      <div
        className={cn("h-full rounded-full transition-all", tones[type])}
        style={{ width: `${(now / max) * 100}%` }}
      />
    </div>
  );
}

/** One Tab stop for the bar; the arrow keys move between its parts. */
function Segments({
  segments,
  max,
  height,
  label,
  className,
}: {
  segments: Segment[];
  max: number;
  height: number;
  label: string;
  className?: string;
}) {
  const [active, setActive] = useState(0);
  const parts = useRef<(HTMLSpanElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const step: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowLeft: active - 1,
      Home: 0,
      End: segments.length - 1,
    };
    const next = step[e.key];
    if (next === undefined) return;
    e.preventDefault();
    parts.current[Math.max(0, Math.min(segments.length - 1, next))]?.focus();
  };
  const filled = segments.reduce((sum, s) => sum + s.value, 0);
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("w-full overflow-hidden rounded-full bg-muted", className)}
      style={{ height }}
    >
      <div
        className="flex h-full gap-0.5"
        style={{ width: `${Math.min(1, filled / max) * 100}%` }}
        onKeyDown={onKeyDown}
      >
        {segments.map((s, i) => (
          <Tooltip key={s.ariaLabel} text={s.tooltip}>
            <span
              role="img"
              aria-label={s.ariaLabel}
              tabIndex={i === Math.min(active, segments.length - 1) ? 0 : -1}
              ref={(el) => void (parts.current[i] = el)}
              onFocus={() => setActive(i)}
              className={cn(
                "h-full min-w-0.5 outline-ring focus-visible:outline-2 focus-visible:-outline-offset-2",
                s.className,
              )}
              style={{ flexBasis: `${(s.value / filled) * 100}%` }}
            />
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
