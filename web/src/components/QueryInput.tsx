// A text field whose text is a filter query, with suggestions that complete the word at the caret and a "?" button that
// explains the syntax. The field owns Up, Down, Enter, Tab and Escape only while the list is open; otherwise the
// screen's onKeyDown gets them.
import { Popover as Base } from "@base-ui/react/popover";
import { CircleHelp, X } from "lucide-react";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { cn } from "@/lib/utils";
import {
  parseQuery,
  suggestQuery,
  type Qualifier,
  type Suggestion,
} from "../filter/query";
import { Button } from "./Button";
import { Input } from "./Input";
import { KeyboardInput } from "./KeyboardInput";
import { Note } from "./Note";
import { Popover } from "./Popover";
import { usePhone } from "../responsive";

type Props = {
  id: string;
  "aria-label": string;
  value: string;
  onChange: (value: string) => void;
  qualifiers: readonly Qualifier[];
  placeholder?: string;
  /** One key that focuses the field from anywhere on the page; the field shows it as a key cap while it is empty. */
  shortcut?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
};

function Label({ label, match }: Suggestion) {
  const [a, b] = match ?? [0, 0];
  if (b <= a) return label;
  return (
    <>
      {label.slice(0, a)}
      {/* Bold as well as brighter, so the match doesn't rest on colour. */}
      <mark className="bg-transparent font-bold text-inherit">
        {label.slice(a, b)}
      </mark>
      {label.slice(b)}
    </>
  );
}

const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName));

export function QueryInput({
  id,
  value,
  onChange,
  qualifiers,
  shortcut,
  onKeyDown,
  ...rest
}: Props) {
  const listId = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // State, not a ref: the list mounts with the popup, after the render that opened it.
  const [list, setList] = useState<HTMLUListElement | null>(null);
  // Where the caret goes once a picked suggestion is in the field.
  const placeCaret = useRef<number | null>(null);
  // Set while the clear button hands focus back, so that focus does not reopen the list it just closed.
  const refocusing = useRef(false);

  const suggestions =
    caret === null || dismissed ? [] : suggestQuery(value, caret, qualifiers);
  const open = suggestions.length > 0;
  const current = Math.min(active, suggestions.length - 1);

  useLayoutEffect(() => {
    if (placeCaret.current === null) return;
    input.current?.setSelectionRange(placeCaret.current, placeCaret.current);
    placeCaret.current = null;
  });
  useEffect(() => {
    if (open)
      list
        ?.querySelector(`[data-index="${current}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [current, open, list]);
  // The shortcut key focuses the field from anywhere, unless focus is already in something editable.
  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (
        e.key !== shortcut ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.isComposing ||
        e.keyCode === 229 ||
        editable(e.target)
      )
        return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shortcut]);

  const edit = (text: string, at: number, close: boolean) => {
    onChange(text);
    setCaret(at);
    setActive(0);
    setDismissed(close);
  };
  const pick = (s: Suggestion) => {
    placeCaret.current = s.caret;
    edit(s.text, s.caret, !s.keepOpen);
    input.current?.focus();
  };
  const clear = () => {
    edit("", 0, true);
    refocusing.current = true;
    input.current?.focus();
    refocusing.current = false;
  };
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = suggestions.length;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((current + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (
      open &&
      (e.key === "Enter" || e.key === "Tab") &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      pick(suggestions[current]!);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
    } else onKeyDown?.(e);
  };

  // Problems of terms that are finished: the one the caret is in is still being typed.
  const problems = parseQuery(value, qualifiers).problems.filter(
    (p) => caret === null || caret < p.span[0] || caret > p.span[1],
  );
  const problemsId = `${listId}-problems`;

  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            {...rest}
            ref={input}
            id={id}
            size="small"
            className="[&_input]:pr-9"
            value={value}
            role="combobox"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-keyshortcuts={shortcut}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open ? `${listId}-${current}` : undefined}
            aria-describedby={problems.length ? problemsId : undefined}
            onChange={(e) =>
              edit(
                e.target.value,
                e.target.selectionStart ?? e.target.value.length,
                false,
              )
            }
            onSelect={(e) => {
              if (document.activeElement === e.currentTarget)
                setCaret(e.currentTarget.selectionStart);
            }}
            onFocus={(e) => {
              setCaret(e.currentTarget.selectionStart);
              if (!refocusing.current) setDismissed(false);
            }}
            onBlur={() => setCaret(null)}
            onKeyDown={keys}
          />
          <div className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center">
            {value !== "" ? (
              <Button
                svgOnly
                size="tiny"
                variant="tertiary"
                className="pointer-events-auto"
                aria-label="Clear Filter"
                onMouseDown={(e) => e.preventDefault()}
                onClick={clear}
              >
                <X />
              </Button>
            ) : (
              shortcut && (
                <span aria-hidden className="pr-1">
                  <KeyboardInput small>{shortcut}</KeyboardInput>
                </span>
              )
            )}
          </div>
        </div>
        <Help qualifiers={qualifiers} />
      </div>
      {problems.length > 0 && (
        <Note id={problemsId} variant="warning" size="small" role="status">
          {problems.map((p) => p.message).join(" · ")}
        </Note>
      )}
      <Base.Root open={open}>
        <Base.Portal>
          {/* Above or below the field, never beside it, and no taller than the room there. */}
          <Base.Positioner
            anchor={input}
            side="bottom"
            align="start"
            sideOffset={4}
            collisionAvoidance={{
              side: "flip",
              align: "shift",
              fallbackAxisSide: "none",
            }}
            className="isolate z-(--z-menu)"
          >
            <Base.Popup
              role="presentation"
              initialFocus={false}
              finalFocus={false}
              onMouseDown={(e) => e.preventDefault()}
              // Base UI keeps the popup a frame after the last row has gone.
              hidden={!open}
              className="w-(--anchor-width) min-w-[min(200px,calc(100vw-16px))] rounded-3xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none"
            >
              <ul
                ref={setList}
                id={listId}
                role="listbox"
                aria-label="Suggestions"
                className="max-h-[min(280px,calc(var(--available-height)-12px))] overflow-y-auto"
              >
                {suggestions.map((s, i) => (
                  <li
                    key={`${i}:${s.text}`}
                    id={`${listId}-${i}`}
                    role="option"
                    data-index={i}
                    aria-selected={i === current}
                    className={cn(
                      "flex min-h-9 cursor-default flex-col justify-center gap-0.5 rounded-2xl px-3 py-1.5 touch:min-h-11",
                      i === current && "bg-accent",
                    )}
                    onMouseMove={() => setActive(i)}
                    onClick={() => pick(s)}
                  >
                    <span className="truncate font-mono text-[13px]/5">
                      <Label {...s} />
                    </span>
                    {s.description && (
                      <span className="truncate text-xs text-muted-foreground">
                        {s.description}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Base.Popup>
          </Base.Positioner>
        </Base.Portal>
      </Base.Root>
      <span className="sr-only" aria-live="polite">
        {open
          ? `${suggestions.length} ${suggestions.length === 1 ? "suggestion" : "suggestions"}`
          : ""}
      </span>
    </div>
  );
}

/** The field's "?": the syntax, for who types it. A phone has its Filter button and the suggestions instead. */
function Help({ qualifiers }: { qualifiers: readonly Qualifier[] }) {
  const phone = usePhone();
  if (phone) return null;
  const code = (t: string) => (
    <code className="rounded-md bg-muted px-1 font-mono text-xs">{t}</code>
  );
  return (
    <Popover
      label="Query Help"
      position="bottom-end"
      width={320}
      trigger={
        <Button svgOnly variant="tertiary" size="small" aria-label="Query Help">
          <CircleHelp />
        </Button>
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {qualifiers.map((q) => (
          <Fragment key={q.name}>
            <dt className="font-mono text-xs/5">{q.name}:</dt>
            <dd className="text-muted-foreground">{q.help}</dd>
          </Fragment>
        ))}
      </dl>
      <p className="mt-3 text-muted-foreground">
        {code("a,b")} matches either value. Different qualifiers must all match,
        and so must the same one typed twice. A leading {code("-")} leaves
        values out, where a qualifier allows it. Double quotes keep spaces and
        commas in a value.
        {qualifiers.some((q) => q.none) && (
          <> {code("no:name")} matches what has no value for that qualifier.</>
        )}{" "}
        Other words are free text.
      </p>
    </Popover>
  );
}
