// Kestrel's button on shadcn's variants and Base UI, with the props the screens already pass.
import {
  forwardRef,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Variant =
  "default" | "primary" | "secondary" | "tertiary" | "error" | "warning";
type Size = "tiny" | "small" | "medium" | "large";

type Own = {
  variant?: Variant;
  size?: Size;
  prefix?: ReactNode;
  suffix?: ReactNode;
  loading?: boolean;
  /** Icon-only: the icon is the child and `aria-label` is the name. */
  svgOnly?: boolean;
  width?: number | string;
};

export type ButtonProps = Own &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "prefix"> & {
    typeName?: "button" | "submit" | "reset";
  };
type ButtonLinkProps = Own &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "prefix"> & { href: string };

const variants = {
  default: "default",
  primary: "default",
  secondary: "outline",
  tertiary: "ghost",
  error: "destructive",
  warning: "outline",
} as const;
const sizes = {
  tiny: "xs",
  small: "sm",
  medium: "default",
  large: "lg",
} as const;
const iconSizes = {
  tiny: "icon-xs",
  small: "icon-sm",
  medium: "icon",
  large: "icon-lg",
} as const;

function classes({
  variant = "secondary",
  size = "medium",
  svgOnly,
  className,
}: Own & { className?: string }) {
  const shade = buttonVariants({
    variant: variants[variant],
    size: (svgOnly ? iconSizes : sizes)[size],
  });
  return cn(
    shade,
    variant === "warning" && "text-amber-600 dark:text-amber-400",
    className,
  );
}

function content(
  { prefix, suffix, loading, svgOnly }: Own,
  children: ReactNode,
) {
  if (svgOnly) return loading ? <Spinner /> : children;
  return (
    <>
      {loading ? <Spinner aria-hidden /> : prefix}
      {children}
      {suffix}
    </>
  );
}

export const Button = forwardRef(function Button(
  props: ButtonProps,
  ref: Ref<HTMLButtonElement>,
) {
  const {
    variant,
    size,
    prefix,
    suffix,
    loading,
    svgOnly,
    width,
    className,
    children,
    disabled,
    typeName = "button",
    style,
    ...rest
  } = props;
  return (
    <button
      ref={ref}
      type={typeName}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      // A button given a width still gives way to its neighbours in a row.
      className={classes({
        variant,
        size,
        svgOnly,
        className: cn(width !== undefined && "min-w-0 shrink", className),
      })}
      style={width === undefined ? style : { width, ...style }}
      {...rest}
    >
      {content({ prefix, suffix, loading, svgOnly }, children)}
    </button>
  );
});

export const ButtonLink = forwardRef(function ButtonLink(
  props: ButtonLinkProps,
  ref: Ref<HTMLAnchorElement>,
) {
  const {
    variant,
    size,
    prefix,
    suffix,
    loading,
    svgOnly,
    width,
    className,
    children,
    style,
    ...rest
  } = props;
  return (
    <a
      ref={ref}
      className={classes({ variant, size, svgOnly, className })}
      style={width === undefined ? style : { width, ...style }}
      {...rest}
    >
      {content({ prefix, suffix, loading, svgOnly }, children)}
    </a>
  );
});
