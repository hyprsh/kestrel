// chrome: layout
// A phone's Title page: artwork from edge to edge, and the Back button that floats over it.
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "../components/Button";

/** `art` across the whole width of the page, with `children` (the name and facts) over its foot, on a fade into the page. */
export function ArtworkHeader({
  art,
  children,
}: {
  art: ReactNode;
  children: ReactNode;
}) {
  return (
    // The negative margins undo the page's padding.
    <div className="relative -mx-4 -mt-4">
      {art}
      <div className="absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-background via-background/85 to-transparent px-4 pt-20 pb-1">
        {children}
      </div>
    </div>
  );
}

/** How far the page scrolls before its text reaches the two buttons over the artwork. */
const textUnderButtons = 200;

/**
 * Back, over the artwork: it stays while the page scrolls. Behind it and the menu across from it lies a band: the status
 * bar's height over the artwork, and once text would scroll under the two buttons, a bar tall enough to hold them.
 */
export function FloatingBack({ onClick }: { onClick: () => void }) {
  const band = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    // The page beside this piece is what scrolls, and a scroll does not bubble: it is caught on the way down.
    const holder = band.current?.parentElement;
    if (!holder) return;
    const onScroll = (e: Event) => {
      const page = e.target as HTMLElement;
      // Only the page itself: a sideways row inside it (the season picker) scrolls too.
      if (page.parentElement === holder)
        setScrolled(page.scrollTop > textUnderButtons);
    };
    holder.addEventListener("scroll", onScroll, true);
    return () => holder.removeEventListener("scroll", onScroll, true);
  }, []);
  return (
    <>
      <div
        ref={band}
        data-scrolled={scrolled ? "" : undefined}
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[env(safe-area-inset-top)] bg-background/85 backdrop-blur-xl data-scrolled:h-[calc(env(safe-area-inset-top)+3.75rem)] data-scrolled:border-b"
      />
      <Button
        svgOnly
        aria-label="Back"
        onClick={onClick}
        className="absolute top-[calc(env(safe-area-inset-top)+0.5rem)] left-3 z-10 size-11 rounded-full bg-background/85 shadow-sm backdrop-blur-xl dark:bg-background/85"
      >
        <ChevronLeft aria-hidden className="size-5" />
      </Button>
    </>
  );
}

/** The one other control over the artwork, in the corner across from Back: a "…" menu. */
export function FloatingCorner({ children }: { children: ReactNode }) {
  return (
    <div className="absolute top-[calc(env(safe-area-inset-top)+0.5rem)] right-3 z-10 flex size-11 items-center justify-center rounded-full bg-background/85 shadow-sm backdrop-blur-xl [&_button]:size-11 [&_button]:rounded-full">
      {children}
    </div>
  );
}
