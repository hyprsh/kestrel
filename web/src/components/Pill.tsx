// A small chip: a button when it does something, with an icon or a status dot and a quieter figure after its label.
import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState, type DotVariant } from "./StatusDot";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: "sm";
  icon?: ReactNode;
  status?: DotState;
  statusVariant?: DotVariant;
  /** What the dot means, read as part of the name. */
  statusLabel?: string;
  trailing?: ReactNode;
};

export const Pill = forwardRef(function Pill(
  {
    size,
    icon,
    status,
    statusVariant,
    statusLabel,
    trailing,
    className,
    children,
    onClick,
    ...rest
  }: Props,
  ref: Ref<HTMLElement>,
) {
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      ref={ref as Ref<HTMLButtonElement>}
      type={onClick ? "button" : undefined}
      onClick={onClick}
      className={cn(
        "relative inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-full border bg-card px-2.5 text-xs font-medium whitespace-nowrap tabular-nums outline-ring",
        onClick &&
          "cursor-pointer hover:bg-muted focus-visible:outline-2 aria-expanded:bg-muted pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:inset-x-0",
        size === "sm" && "h-5 px-2 text-[11px]",
        className,
      )}
      {...rest}
    >
      {status ? (
        <StatusDot
          state={status}
          variant={statusVariant}
          label={false}
          title={null}
          aria-hidden
          className="[&>span]:size-2"
        />
      ) : (
        icon && (
          <span aria-hidden className="flex">
            {icon}
          </span>
        )
      )}
      <span className="min-w-0 truncate">{children}</span>
      {statusLabel && <span className="sr-only">{`, ${statusLabel}`}</span>}
      {trailing != null && trailing !== false && (
        <span className="font-normal text-muted-foreground">{trailing}</span>
      )}
    </Tag>
  );
});
