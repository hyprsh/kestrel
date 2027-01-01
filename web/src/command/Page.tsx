import { ChevronRight, Folder } from "lucide-react";
import {
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
  type TouchEvent,
} from "react";
import { Button } from "../components/Button";
import { CommandMenuGroup, CommandMenuInput } from "../components/CommandMenu";
import { TitleBar } from "../components/TitleBar";
import { Separator } from "../components/ui/separator";
import { usePhone } from "../responsive";
import { Row } from "./Rows";

/** Whether a page's filter leaves a row with these words in. */
export const matches = (query: string, ...text: (string | undefined)[]) => {
  const hay = text.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
};

/**
 * The frame of a page inside the menu and of the lists opened from it. `crumbs` is the page's name, then the lists' names. A
 * phone has a title bar with Back in place of the field; `field` is what a list's field is for where a phone needs it too.
 */
export function Page({
  crumbs,
  inputRef,
  onPop,
  field,
  children,
}: {
  crumbs: string[];
  inputRef: RefObject<HTMLInputElement | null>;
  onPop: () => void;
  field?: string;
  children: ReactNode;
}) {
  const phone = usePhone();
  const wrap = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const level = crumbs.length - 1;
  // A page slides in from the right on a phone, and the one below it returns from the left.
  const depth = useRef(-1);
  const dir = level >= depth.current ? "cmd-push" : "cmd-pop";
  useEffect(() => {
    depth.current = level;
  });
  // The input is gone on a phone's page and lists, and a row click takes focus off it: put focus where the keys work.
  useEffect(() => {
    if (phone) wrap.current?.closest<HTMLElement>('[role="dialog"]')?.focus();
    else inputRef.current?.focus();
  }, [phone, level, inputRef]);
  const edge = (e: TouchEvent) => {
    if (e.type === "touchstart") {
      const t = e.touches[0];
      swipe.current = t.clientX < 24 ? { x: t.clientX, y: t.clientY } : null;
    } else if (swipe.current) {
      const t = e.changedTouches[0];
      const s = swipe.current;
      swipe.current = null;
      if (t.clientX - s.x > 72 && Math.abs(t.clientY - s.y) < 60) onPop();
    }
  };

  return (
    <div
      key={level}
      ref={wrap}
      className={`cmd-level ${dir} flex min-h-0 flex-1 flex-col`}
      onTouchStart={phone ? edge : undefined}
      onTouchEnd={phone ? edge : undefined}
    >
      {phone && (
        <TitleBar
          always
          opaque
          back={{
            label: level ? `Back to ${crumbs[level - 1]}` : "Back to Results",
            onClick: onPop,
          }}
          title={crumbs[level]}
        />
      )}
      {(!phone || field) && (
        <CommandMenuInput
          prefix={
            phone ? undefined : (
              <span className="flex items-center gap-1.5">
                {crumbs.map((c, i) => (
                  <span
                    key={i}
                    className="text-sm flex items-center gap-1.5 whitespace-nowrap text-foreground"
                  >
                    {c}
                    <ChevronRight
                      aria-hidden
                      className="size-3.5 text-muted-foreground"
                    />
                  </span>
                ))}
              </span>
            )
          }
          aria-label={
            level ? crumbs.join(" › ") : `Filter the choices for ${crumbs[0]}`
          }
          placeholder={field ?? (level ? "Filter…" : "Filter the choices…")}
          hideClose
        />
      )}
      {children}
    </div>
  );
}

/** A phone's button that does what the page is for; it stays at the bottom. */
export function PhoneAction({
  label,
  summary,
  disabled,
  loading,
  onClick,
}: {
  label: string;
  summary: string;
  disabled?: boolean;
  loading: boolean;
  onClick: () => void;
}) {
  return (
    <div className="shrink-0">
      <Separator />
      <div className="flex flex-col gap-2 px-4 pt-3 pb-[max(1.75rem,env(safe-area-inset-bottom))]">
        <span className="text-xs text-center text-muted-foreground">
          {summary}
        </span>
        <Button
          variant="primary"
          size="large"
          className="w-full"
          onClick={onClick}
          disabled={disabled}
          loading={loading}
        >
          {label}
        </Button>
      </div>
    </div>
  );
}

/** The list of Root folders; the first is the default, chosen as null. */
export function RootRows({
  roots,
  root,
  onChoose,
}: {
  roots: string[];
  root: string | null;
  onChoose: (root: string | null) => void;
}) {
  return (
    <CommandMenuGroup>
      {roots.map((r, i) => (
        <Row
          key={r}
          icon={<Folder />}
          title={r}
          sub={
            i === 0 ? "Where Kestrel files it unless told otherwise" : undefined
          }
          check={r === (root ?? roots[0])}
          run={() => onChoose(i === 0 ? null : r)}
        />
      ))}
    </CommandMenuGroup>
  );
}
