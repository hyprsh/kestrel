// A list of destinations in a sidebar or a settings page, one marked current.
import { useId, type MouseEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type ItemProps = {
  icon?: ReactNode;
  /** A count, or a mark that `trailingLabel` puts in words. */
  trailing?: ReactNode;
  trailingLabel?: string;
  current?: boolean | "true" | "page";
  href?: string;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  "aria-controls"?: string;
  "aria-label"?: string;
  className?: string;
  children?: ReactNode;
};

export function NavItem({
  icon,
  trailing,
  trailingLabel,
  current,
  href,
  className,
  children,
  ...rest
}: ItemProps) {
  const count = typeof trailing === "number";
  const spoken = count ? String(trailing) : trailingLabel;
  const Tag = (href === undefined ? "button" : "a") as "a";
  return (
    <li>
      <Tag
        href={href}
        type={href === undefined ? "button" : undefined}
        aria-current={
          current ? (current === true ? "page" : current) : undefined
        }
        className={cn(
          "relative m-0 box-border flex h-9 w-full cursor-pointer items-center gap-2 rounded-2xl border-0 bg-transparent px-3 text-left text-sm font-medium text-muted-foreground no-underline outline-ring transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 pointer-coarse:h-11 max-sm:h-11",
          current && "bg-muted text-foreground",
          className,
        )}
        {...rest}
      >
        {icon && (
          <span
            aria-hidden
            className="inline-flex size-4 shrink-0 items-center justify-center"
          >
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-auto truncate">{children}</span>
        {spoken && <span className="sr-only">, </span>}
        {trailing !== undefined && trailing !== null && trailing !== false && (
          <span
            aria-hidden={count ? undefined : true}
            className={cn(
              "ml-auto inline-flex shrink-0 items-center",
              count && "text-xs tabular-nums",
            )}
          >
            {trailing}
          </span>
        )}
        {spoken && !count && <span className="sr-only">{spoken}</span>}
      </Tag>
    </li>
  );
}

const list = "m-0 flex list-none flex-col gap-0.5 p-0";

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <li className="not-first:mt-4">
      <div
        id={id}
        className="mb-1 px-3 text-xs/5 font-medium text-muted-foreground"
      >
        {title}
      </div>
      <ul role="list" aria-labelledby={id} className={list}>
        {children}
      </ul>
    </li>
  );
}

function List({
  children,
  ...rest
}: {
  "aria-label": string;
  children: ReactNode;
}) {
  return (
    <nav className="block min-w-0" {...rest}>
      <ul role="list" className={list}>
        {children}
      </ul>
    </nav>
  );
}

export const NavList = Object.assign(List, { Group, Item: NavItem });
