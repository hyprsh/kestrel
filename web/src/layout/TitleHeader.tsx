// chrome: layout
// A phone's Title page: the header bar, with Back at its start and the "…" menu at its end.
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../components/Button";

/** The bar over the page, which stays while it scrolls, and Back to the Library in it. */
export function TitleBack({ onClick }: { onClick: () => void }) {
  return (
    <>
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 z-10 h-[calc(env(safe-area-inset-top)+3.75rem)] border-b bg-background"
      />
      <Button
        variant="tertiary"
        aria-label="Back to Library"
        prefix={<ChevronLeft aria-hidden className="size-5" />}
        onClick={onClick}
        className="absolute top-[calc(env(safe-area-inset-top)+0.5rem)] left-2 z-10 h-11"
      >
        Library
      </Button>
    </>
  );
}

/** The other control of the bar, across from Back: a "…" menu. */
export function TitleCorner({ children }: { children: ReactNode }) {
  return (
    <div className="absolute top-[calc(env(safe-area-inset-top)+0.5rem)] right-2 z-10 flex size-11 items-center justify-center [&_button]:size-11">
      {children}
    </div>
  );
}
