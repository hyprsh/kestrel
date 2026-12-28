// chrome: layout
import type { ReactNode } from "react";

/** The card of one Profile: name, what uses it and its action in a row, then the quality chips and a line of facts. `selected` marks the one open in the sheet. */
export function ProfileCard({
  name,
  uses,
  action,
  selected,
  children,
}: {
  name: string;
  uses: ReactNode;
  action: ReactNode;
  selected: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={name}
      className={`flex flex-col gap-2.5 rounded-md px-4 py-3.5 ring-1 ring-foreground/10 ${selected ? "bg-muted shadow-[0_0_0_1px_var(--border),inset_2px_0_0_var(--foreground)]" : ""}`}
    >
      <div className="flex items-center gap-2.5">
        <h3 className="text-base/5 font-semibold">{name}</h3>
        <span className="text-[13px]/4 min-w-0 flex-1 text-muted-foreground">
          {uses}
        </span>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A quality of a Profile's ladder: `plain`, the `cutoff` dark, or `no` (not accepted) struck through. */
export function QualityChip({
  tone = "plain",
  title,
  children,
}: {
  tone?: "plain" | "cutoff" | "no";
  title?: string;
  children: ReactNode;
}) {
  const look =
    tone === "cutoff"
      ? "bg-foreground text-background"
      : tone === "no"
        ? "text-muted-foreground line-through shadow-[inset_0_0_0_1px_var(--border)]"
        : "bg-muted";
  return (
    <span
      title={title}
      data-tone={tone}
      className={`text-xs inline-flex h-[22px] items-center rounded px-2 whitespace-nowrap ${look}`}
    >
      {children}
    </span>
  );
}

export function QualityChips({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1">{children}</div>;
}

/** The facts line under a Profile's chips. */
export function ProfileFacts({ children }: { children: ReactNode }) {
  return (
    <div className="text-[13px]/4 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
      {children}
    </div>
  );
}

/** The defaults line over the Profile cards: a name, what it holds and a button. */
export function DefaultsLine({
  label,
  action,
  children,
}: {
  label: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md px-4 py-3.5 ring-1 ring-foreground/10"
    >
      <h3 className="text-sm min-w-fit flex-1 whitespace-nowrap font-medium">
        {label}
      </h3>
      <div className="text-[13px]/4 flex flex-wrap gap-x-6 gap-y-1">
        {children}
      </div>
      {action}
    </section>
  );
}
