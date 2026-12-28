// An on/off setting that takes effect at once: shadcn's Switch, with its label beside it.
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Switch } from "./ui/switch";

type Props = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  size?: "small" | "medium";
  /** The switch comes before its label. */
  switchFirst?: boolean;
  title?: string;
  tabIndex?: number;
  "aria-label"?: string;
  "aria-hidden"?: boolean;
  children?: ReactNode;
};

export function Toggle({
  checked,
  onChange,
  disabled,
  size = "medium",
  switchFirst,
  children,
  ...rest
}: Props) {
  const id = useId();
  const control = (
    <Switch
      nativeButton
      render={<button type="button" />}
      id={id}
      size={size === "small" ? "sm" : "default"}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onChange(next)}
      {...rest}
    />
  );
  if (children === undefined) return control;
  return (
    <label
      htmlFor={id}
      className={cn(
        "inline-flex items-center gap-2 text-sm",
        switchFirst && "flex-row-reverse",
        disabled && "opacity-50",
      )}
    >
      <span>{children}</span>
      {control}
    </label>
  );
}
