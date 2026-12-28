// The button at the end of a list that adds the next page.
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./Button";

export function LoadMoreButton({
  noGap,
  className,
  ...rest
}: ButtonProps & { noGap?: boolean }) {
  return (
    <Button
      variant="secondary"
      className={cn("w-full", !noGap && "mt-3", className)}
      {...rest}
    />
  );
}
