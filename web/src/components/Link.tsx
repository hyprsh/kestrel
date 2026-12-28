// An inline text link; `as="button"` for an action that reads as one.
import {
  forwardRef,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type Ref,
} from "react";
import { cn } from "@/lib/utils";

type Props =
  | (AnchorHTMLAttributes<HTMLAnchorElement> & { as?: undefined })
  | (ButtonHTMLAttributes<HTMLButtonElement> & { as: "button" });

const shade =
  "inline m-0 cursor-pointer rounded-sm border-0 bg-transparent p-0 font-[inherit] text-foreground underline decoration-foreground/35 underline-offset-3 outline-ring hover:decoration-current focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50";

export const Link = forwardRef(function Link(
  props: Props,
  ref: Ref<HTMLElement>,
) {
  if (props.as === "button") {
    const { as: _, className, ...rest } = props;
    return (
      <button
        ref={ref as Ref<HTMLButtonElement>}
        type="button"
        className={cn(shade, className)}
        {...rest}
      />
    );
  }
  const { as: _, className, ...rest } = props;
  return (
    <a
      ref={ref as Ref<HTMLAnchorElement>}
      className={cn(shade, className)}
      {...rest}
    />
  );
});
