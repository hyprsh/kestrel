// chrome: layout
// A phone's Title page: artwork from edge to edge, and the Back button that floats over it.
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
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

/** Back, over the artwork: it stays while the page scrolls under it, and so does a band behind the status bar. */
export function FloatingBack({ onClick }: { onClick: () => void }) {
  return (
    <>
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[env(safe-area-inset-top)] bg-background/85 backdrop-blur-xl" />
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
