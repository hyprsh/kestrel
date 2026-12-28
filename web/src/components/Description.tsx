// A term and its value.
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = Omit<HTMLAttributes<HTMLDListElement>, "title" | "content"> & {
  title: ReactNode;
  content?: ReactNode;
  layout?: "horizontal";
  /** How wide the term is, so that the values of a stack line up. */
  termWidth?: number | string;
  /** One line, ended with an ellipsis. */
  ellipsis?: boolean;
};

export function Description({
  title,
  content,
  layout,
  termWidth,
  ellipsis,
  className,
  children,
  ...rest
}: Props) {
  const across = layout === "horizontal";
  return (
    <dl
      className={cn(
        "m-0 flex min-w-0 text-sm",
        across ? "flex-row items-baseline gap-3" : "flex-col gap-2",
        className,
      )}
      {...rest}
    >
      <dt
        className={cn("m-0 text-muted-foreground", across && "shrink-0")}
        style={across && termWidth ? { minWidth: termWidth } : undefined}
      >
        {title}
      </dt>
      <dd
        className={cn(
          "m-0 min-w-0 font-medium wrap-anywhere",
          across && "flex-1",
          ellipsis && "max-w-full truncate",
        )}
        title={ellipsis && typeof content === "string" ? content : undefined}
      >
        {content ?? children}
      </dd>
    </dl>
  );
}
