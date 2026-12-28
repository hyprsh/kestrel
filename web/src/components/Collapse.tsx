// A section that opens and closes, on the look of shadcn's Collapsible. Closed, its content stays findable in the page.
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";

type Props = {
  title: ReactNode;
  expanded?: boolean;
  onChange?: (open: boolean) => void;
  /** A quiet disclosure in a row, with its chevron first. Otherwise a section heading. */
  variant?: "inline";
  headingLevel?: 2 | 3 | 4;
  children: ReactNode;
};

export function Collapse({
  title,
  expanded,
  onChange,
  variant,
  headingLevel,
  children,
}: Props) {
  const [own, setOwn] = useState(false);
  const open = expanded ?? own;
  const set = useRef((_: boolean) => {});
  set.current = (next) => {
    setOwn(next);
    onChange?.(next);
  };
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) panel.current?.removeAttribute("hidden");
    else
      panel.current?.setAttribute(
        "hidden",
        "onbeforematch" in document.body ? "until-found" : "",
      );
  }, [open]);
  // Find in page opens it.
  useEffect(() => {
    const el = panel.current;
    const onMatch = () => set.current(true);
    el?.addEventListener("beforematch", onMatch);
    return () => el?.removeEventListener("beforematch", onMatch);
  }, []);
  const inline = variant === "inline";
  const Heading =
    inline && !headingLevel ? "div" : (`h${headingLevel ?? 3}` as const);
  return (
    <div className={cn(!inline && "border-y")}>
      <Heading className="m-0">
        <button
          type="button"
          id={`${id}-trigger`}
          aria-expanded={open}
          aria-controls={`${id}-panel`}
          onClick={() => set.current(!open)}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent p-0 text-left text-sm font-medium outline-ring focus-visible:outline-2",
            inline
              ? "w-auto text-muted-foreground hover:text-foreground"
              : "justify-between py-3",
          )}
        >
          {inline && (
            <ChevronRight
              aria-hidden
              className={cn(
                "size-3.5 transition-transform",
                open && "rotate-90",
              )}
            />
          )}
          <span>{title}</span>
          {!inline && (
            <ChevronDown
              aria-hidden
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
          )}
        </button>
      </Heading>
      <div
        ref={panel}
        id={`${id}-panel`}
        role="region"
        aria-labelledby={`${id}-trigger`}
      >
        <div className={cn(inline ? "pt-2" : "pb-3")}>{children}</div>
      </div>
    </div>
  );
}
