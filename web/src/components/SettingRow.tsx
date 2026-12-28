// A label and its help beside a control, with a mark while the value is edited and not saved.
import { cloneElement, useId, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type ControlProps = {
  id?: string;
  label?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
};

export function SettingRow({
  label,
  help,
  changed,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  changed?: boolean;
  children: ReactElement<ControlProps>;
}) {
  const base = useId();
  const controlId = children.props.id ?? `${base}-control`;
  const labelId = `${base}-label`;
  const hasHelp =
    help !== undefined && help !== null && help !== false && help !== "";
  // A control with no name of its own is also labelled by id: a group cannot be named by <label for>.
  const named =
    !children.props.label &&
    !children.props["aria-label"] &&
    !children.props["aria-labelledby"];
  const describedBy =
    cn(
      children.props["aria-describedby"],
      hasHelp && `${base}-help`,
      changed && `${base}-changed`,
    ) || undefined;
  return (
    <div
      data-setting-row=""
      className={cn(
        "relative flex flex-col gap-3 py-4 pl-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6",
        "[[data-setting-row]+&]:border-t",
        changed &&
          "before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:rounded-full before:bg-primary",
      )}
    >
      <div className="min-w-0 sm:flex-1">
        <label
          id={labelId}
          htmlFor={controlId}
          className="block text-sm font-medium"
        >
          {label}
        </label>
        {hasHelp && (
          <div
            id={`${base}-help`}
            className="mt-0.5 text-[13px]/5 text-muted-foreground"
          >
            {help}
          </div>
        )}
      </div>
      <div className="relative flex min-w-0 sm:basis-70 sm:justify-end [&>div]:min-w-0 [&>div]:flex-auto">
        {cloneElement(children, {
          id: controlId,
          "aria-describedby": describedBy,
          ...(named && { "aria-labelledby": labelId }),
        })}
        {changed && (
          <span id={`${base}-changed`} className="sr-only">
            Unsaved change
          </span>
        )}
      </div>
    </div>
  );
}
