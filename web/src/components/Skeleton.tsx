// A placeholder with the size of what is loading, on shadcn's Skeleton.
import { cn } from "@/lib/utils";
import { Skeleton as Base } from "./ui/skeleton";

type Props = {
  width?: number | string;
  height?: number | string;
  squared?: boolean;
  className?: string;
};

export function Skeleton({ width, height = 24, squared, className }: Props) {
  return (
    <Base
      aria-hidden
      className={cn("block rounded-md", squared && "rounded-none", className)}
      style={{ width, minHeight: height }}
    />
  );
}
