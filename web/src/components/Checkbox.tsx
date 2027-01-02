// shadcn's Checkbox with its label and an optional line under it.
import {
  useId,
  type FocusEventHandler,
  type MouseEventHandler,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Checkbox as Base } from "./ui/checkbox";

type Props = {
  checked: boolean;
  /** Some of what the box stands for is ticked, and not all. */
  indeterminate?: boolean;
  onChange?: (checked: boolean) => void;
  onClick?: MouseEventHandler;
  disabled?: boolean;
  /** Read with the box, but not part of its name. */
  description?: ReactNode;
  tabIndex?: number;
  onFocus?: FocusEventHandler;
  "aria-label"?: string;
  "data-tick"?: string;
  "data-cell"?: string;
  children?: ReactNode;
};

export function Checkbox({
  checked,
  onChange,
  disabled,
  description,
  children,
  ...rest
}: Props) {
  const id = useId();
  const nameId = `${id}-name`;
  const box = (
    <Base
      nativeButton
      render={<button type="button" />}
      id={id}
      checked={checked}
      disabled={disabled}
      onCheckedChange={(next) => onChange?.(next)}
      aria-labelledby={children === undefined ? undefined : nameId}
      aria-describedby={description ? `${id}-desc` : undefined}
      {...rest}
    />
  );
  if (children === undefined) return box;
  return (
    <div
      className={cn(
        "grid grid-cols-[auto_1fr] items-center gap-x-2 text-sm",
        disabled && "opacity-50",
      )}
    >
      {box}
      <label htmlFor={id} id={nameId}>
        {children}
      </label>
      {description && (
        <label
          htmlFor={id}
          id={`${id}-desc`}
          className="col-start-2 text-muted-foreground"
        >
          {description}
        </label>
      )}
    </div>
  );
}
