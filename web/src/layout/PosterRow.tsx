// chrome: layout
import { Button } from "../components/Button";
import { TitlePoster } from "../poster";

export type PosterItem = {
  key: string;
  titleId: number;
  hasPoster: boolean;
  name: string;
  line: string;
};

/** Titles as posters in one row that scrolls sideways under a heading: what a phone shows in place of a list card. */
export function PosterRow({
  title,
  link,
  items,
  onOpenTitle,
}: {
  title: string;
  link?: { label: string; onOpen: () => void };
  items: PosterItem[];
  onOpenTitle: (id: number) => void;
}) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold tracking-tight">{title}</h2>
        {link && (
          <Button
            variant="tertiary"
            size="small"
            aria-label={`Open ${link.label}`}
            onClick={link.onOpen}
          >
            See All
          </Button>
        )}
      </div>
      <ul className="-mx-4 m-0 flex snap-x scroll-px-4 list-none gap-3 overflow-x-auto px-4 py-0">
        {items.map((item) => (
          <li key={item.key} className="w-28 shrink-0 snap-start">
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
              <span className="w-full truncate text-xs text-muted-foreground">
                {item.line}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
