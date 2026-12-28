// The browser's own select, in the look of shadcn's Native Select: a phone gets its native picker.
import { ChevronDown } from "lucide-react";
import { useId, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> & {
  size?: "small";
  label?: string;
  hint?: ReactNode;
  error?: string;
  options?: { value: string; label: string; disabled?: boolean }[];
  /** Classes of the bordered field. `className` goes on the whole thing. */
  wrapperClassName?: string;
};

export function Select({
  size,
  label,
  hint,
  error,
  options,
  className,
  wrapperClassName,
  id,
  children,
  "aria-describedby": describedBy,
  ...rest
}: Props) {
  const auto = useId();
  const fieldId = id ?? auto;
  const noteId = `${fieldId}-note`;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={fieldId} className="text-sm font-medium">
          {label}
        </label>
      )}
      <div className={cn("relative", wrapperClassName)}>
        <select
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            cn(describedBy, (error || hint) && noteId) || undefined
          }
          className={cn(
            "h-9 w-full appearance-none rounded-3xl border border-transparent bg-input/50 py-1 pr-9 pl-3 text-sm outline-none",
            "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50",
            "aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 touch:h-11 pointer-coarse:text-base [&_option]:bg-popover [&_option]:text-popover-foreground",
            size === "small" && "h-8",
          )}
          {...rest}
        >
          {options
            ? options.map((o) => (
                <option key={o.value} value={o.value} disabled={o.disabled}>
                  {o.label}
                </option>
              ))
            : children}
        </select>
        <ChevronDown
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
      </div>
      {error ? (
        <div id={noteId} role="alert" className="text-sm text-destructive">
          {error}
        </div>
      ) : (
        hint && (
          <div id={noteId} className="text-sm text-muted-foreground">
            {hint}
          </div>
        )
      )}
    </div>
  );
}
