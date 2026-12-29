// A wrapping grid of things that open, each a poster over two lines, and the wide picture of a video.
import type { ReactNode } from "react";

export function PosterTiles({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3"
    >
      {children}
    </ul>
  );
}

export function PosterTile({
  poster,
  title,
  line,
  onClick,
}: {
  poster: ReactNode;
  title: string;
  line: string;
  onClick: () => void;
}) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        className="flex w-full min-w-0 cursor-pointer flex-col gap-1 rounded-xl p-1 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onClick}
      >
        {poster}
        <span className="truncate text-sm font-medium">{title}</span>
        <span className="truncate text-xs text-muted-foreground">{line}</span>
      </button>
    </li>
  );
}

export function WideThumbnail({ src }: { src: string }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      className="aspect-video w-20 shrink-0 rounded-sm bg-muted object-cover"
    />
  );
}
