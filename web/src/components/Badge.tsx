// A status badge: shadcn's Badge, with the hues the screens use for state.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Badge as Base } from "./ui/badge";

const hues = {
  gray: [
    "bg-secondary text-secondary-foreground",
    "bg-primary text-primary-foreground",
  ],
  blue: [
    "bg-blue-500/10 text-blue-700 dark:text-blue-300",
    "bg-blue-600 text-white",
  ],
  amber: [
    "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    "bg-amber-500 text-black",
  ],
  red: ["bg-destructive/10 text-destructive", "bg-destructive text-white"],
  green: [
    "bg-green-500/10 text-green-700 dark:text-green-300",
    "bg-green-600 text-white",
  ],
  teal: [
    "bg-teal-500/10 text-teal-700 dark:text-teal-300",
    "bg-teal-600 text-white",
  ],
  purple: [
    "bg-purple-500/10 text-purple-700 dark:text-purple-300",
    "bg-purple-600 text-white",
  ],
};

export type BadgeHue = keyof typeof hues;

type Props = {
  variant?: BadgeHue | "default" | "error";
  contrast?: "low";
  size?: "sm" | "md" | "lg";
  title?: string;
  className?: string;
  children?: ReactNode;
};

export function Badge({
  variant = "gray",
  contrast,
  size = "md",
  className,
  ...rest
}: Props) {
  const hue =
    variant === "default" ? "gray" : variant === "error" ? "red" : variant;
  return (
    <Base
      className={cn(
        hues[hue][contrast === "low" ? 0 : 1],
        size === "lg" && "h-6 px-2.5 text-sm",
        size === "sm" && "h-4.5 px-1.5",
        className,
      )}
      {...rest}
    />
  );
}
