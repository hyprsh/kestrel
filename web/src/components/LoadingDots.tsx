// A short wait, said in words with a spinner.
import type { ReactNode } from "react";
import { Spinner } from "./ui/spinner";

export function LoadingDots({ children }: { children: ReactNode }) {
  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-2 text-muted-foreground"
    >
      <Spinner aria-hidden className="size-3.5" />
      {children}
    </span>
  );
}
