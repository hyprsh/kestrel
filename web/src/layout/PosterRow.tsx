// chrome: layout
import type { ReactNode } from "react";
import { Button } from "../components/Button";
import { TitlePoster } from "../poster";

export type PosterItem = {
  key: string;
  titleId: number;
  hasPoster: boolean;
  name: string;
  line: string;
  /** A small mark after the line, such as the Version's tag. */
  tag?: ReactNode;
};

/** Titles as posters in one row that scrolls sideways under a heading: what a phone shows in place of a list card. */
export function PosterRow({
  title,
  link,
  count,
  items,
  nav,
  onOpenTitle,
}: {
  title: string;
  link?: { label: string; onOpen: () => void };
  /** A grey figure after the title, and in the region's name. */
  count?: number;
  items: PosterItem[];
  /** The row's place in the Overview's j/k selection; a row outside one leaves it out. */
  nav?: { base: number; sel: number; select: (index: number) => void };
  onOpenTitle: (id: number) => void;
}) {
  return (
    <section
      aria-label={count ? `${title} · ${count}` : title}
      className="flex min-w-0 flex-col gap-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 flex-1 text-base font-semibold tracking-tight">
          {title}
          {!!count && (
            <span className="ml-2 text-[13px]/4 font-normal text-muted-foreground tabular-nums">
              {count}
            </span>
          )}
        </h2>
        {link && (
          <Button
            variant="tertiary"
            size="small"
            aria-label={`Open ${link.label}`}
            onClick={link.onOpen}
          >
            {link.label}
          </Button>
        )}
      </div>
      <ul className="-mx-4 m-0 flex snap-x scroll-px-4 list-none gap-3 overflow-x-auto px-4 py-1">
        {items.map((item, i) => (
          <li
            key={item.key}
            data-nav={nav && `ov-${nav.base + i}`}
            aria-current={nav && nav.base + i === nav.sel ? "true" : undefined}
            onClick={() => nav?.select(nav.base + i)}
            className="w-32 shrink-0 snap-start rounded-md aria-[current=true]:bg-foreground/5"
          >
            <button
              type="button"
              onClick={() => onOpenTitle(item.titleId)}
              className="flex w-full cursor-pointer flex-col gap-1.5 border-0 bg-transparent p-0 text-left"
            >
              <TitlePoster
                id={item.titleId}
                hasPoster={item.hasPoster}
                size="fill"
              />
              <span className="w-full truncate text-sm font-medium">
                {item.name}
              </span>
              <span className="flex w-full items-center justify-between gap-1 text-xs text-muted-foreground">
                <span className="truncate">{item.line}</span>
                {item.tag}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
