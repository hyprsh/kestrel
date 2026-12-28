// A health or state dot, with its word unless `label` is false.
import { cn } from "@/lib/utils";

const states = {
  success: { word: "Success", color: "text-green-600 dark:text-green-500" },
  warning: { word: "Warning", color: "text-amber-500" },
  error: { word: "Error", color: "text-destructive" },
  info: { word: "Info", color: "text-blue-600 dark:text-blue-400" },
  neutral: { word: "Neutral", color: "text-muted-foreground" },
  pending: {
    word: "Pending",
    color: "text-muted-foreground animate-pulse motion-reduce:animate-none",
  },
};

export type DotState = keyof typeof states;
export type DotVariant = "outline" | "dashed";

type Props = {
  state: DotState;
  variant?: DotVariant;
  label?: string | false;
  /** The name of a dot with no label. `null` drops the native tooltip. */
  title?: string | null;
  "aria-hidden"?: boolean | "true";
  className?: string;
};

export function StatusDot({
  state,
  variant,
  label,
  title,
  className,
  ...rest
}: Props) {
  const { word, color } = states[state];
  const shown = label === false ? null : (label ?? word);
  const name = title ?? shown ?? word;
  return (
    <span
      className={cn(
        "inline-flex min-w-0 items-center gap-2 text-sm/4",
        className,
      )}
      title={title === null ? undefined : name}
      role={shown ? undefined : "img"}
      aria-label={shown ? undefined : name}
      {...rest}
    >
      <span aria-hidden className={cn("flex size-2.5 shrink-0", color)}>
        <svg viewBox="0 0 10 10" className="size-full">
          {variant ? (
            <circle
              cx="5"
              cy="5"
              r="4.25"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray={variant === "dashed" ? "1.67 1.67" : undefined}
            />
          ) : (
            <circle cx="5" cy="5" r="5" fill="currentColor" />
          )}
        </svg>
      </span>
      {shown && <span className="truncate text-foreground">{shown}</span>}
    </span>
  );
}
