// A value to copy, such as a new API key.
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";

export function Snippet({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    // Without a secure context there is no clipboard.
    const written = navigator.clipboard
      ? navigator.clipboard.writeText(text)
      : Promise.reject(new Error("no clipboard"));
    written.then(
      () => setState("copied"),
      () => setState("failed"),
    );
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div
      translate="no"
      className="flex min-w-0 items-center gap-2 rounded-2xl border bg-muted py-1.5 pr-1.5 pl-3.5"
    >
      <pre className="m-0 min-w-0 flex-1 overflow-x-auto font-mono text-[13px]/5">
        <code>{text}</code>
      </pre>
      <Button
        variant="tertiary"
        size="small"
        svgOnly
        aria-label="Copy to Clipboard"
        onClick={copy}
      >
        {state === "copied" ? <Check aria-hidden /> : <Copy aria-hidden />}
      </Button>
      <span className="sr-only" aria-live="polite">
        {state === "copied"
          ? "Copied to clipboard"
          : state === "failed"
            ? "Copy failed. Select the text and copy it manually."
            : ""}
      </span>
    </div>
  );
}
