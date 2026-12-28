// A short message in the page, in the look of shadcn's Alert.
import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

const variants = {
  default: { icon: Info, shade: "text-muted-foreground", glyph: "" },
  success: {
    icon: CircleCheck,
    shade: "",
    glyph: "text-green-600 dark:text-green-400",
  },
  warning: {
    icon: TriangleAlert,
    shade: "",
    glyph: "text-amber-600 dark:text-amber-400",
  },
  error: { icon: CircleAlert, shade: "text-destructive", glyph: "" },
};

type Props = HTMLAttributes<HTMLDivElement> & {
  variant?: keyof typeof variants;
  size?: "small";
  /** Replaces the variant's icon. */
  icon?: ReactNode;
  /** One small control beside the text. */
  action?: ReactNode;
};

/** An error is announced as an alert and a success as a status, unless `role` says otherwise. */
export function Note({
  variant = "default",
  size,
  icon,
  action,
  role,
  className,
  children,
  ...rest
}: Props) {
  const { icon: Glyph, shade, glyph } = variants[variant];
  return (
    <div
      role={
        role ??
        (variant === "error"
          ? "alert"
          : variant === "success"
            ? "status"
            : undefined)
      }
      className={cn(
        "flex min-w-0 items-start gap-2.5 rounded-2xl border bg-card px-3.5 py-2.5 text-sm",
        size === "small" && "gap-2 px-3 py-2 text-[13px]/[18px]",
        shade,
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex shrink-0 [&_svg]:size-4",
          size === "small" && "mt-px",
          glyph,
        )}
      >
        {icon ?? <Glyph />}
      </span>
      <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
      {action && (
        <div className="-my-1 flex shrink-0 items-center gap-2 self-center">
          {action}
        </div>
      )}
    </div>
  );
}
