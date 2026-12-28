// A text field with its label, hint and error, on shadcn's Input.
import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/lib/utils";
import { Input as Base } from "./ui/input";
import { Textarea as BaseArea } from "./ui/textarea";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "prefix"> & {
  size?: "small";
  label?: string;
  hint?: ReactNode;
  error?: string;
  /** An icon inside the field, before the text. */
  prefix?: ReactNode;
  mono?: boolean;
  /** Classes of the whole field, for its width in a row. */
  className?: string;
};

export const Input = forwardRef(function Input(
  {
    size,
    label,
    hint,
    error,
    prefix,
    mono,
    className,
    id,
    "aria-describedby": describedBy,
    ...rest
  }: Props,
  ref: Ref<HTMLInputElement>,
) {
  const auto = useId();
  const inputId = id ?? auto;
  const noteId = `${inputId}-note`;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      {label && (
        <label htmlFor={inputId} className="text-sm font-medium">
          {label}
        </label>
      )}
      <div className="relative">
        {prefix && (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">
            {prefix}
          </span>
        )}
        <Base
          ref={ref}
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            cn(describedBy, (error || hint) && noteId) || undefined
          }
          className={cn(
            size === "small" && "h-8 touch:h-11",
            prefix && "pl-9",
            mono && "font-mono",
          )}
          {...rest}
        />
      </div>
      {error ? (
        <div id={noteId} role="alert" className="text-sm text-destructive">
          {error}
        </div>
      ) : (
        hint && (
          <div id={noteId} className="text-sm text-muted-foreground">
            {hint}
          </div>
        )
      )}
    </div>
  );
});

export function Textarea({
  mono,
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return <BaseArea className={cn(mono && "font-mono", className)} {...rest} />;
}
