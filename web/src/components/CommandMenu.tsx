// The ⌘K menu's dialog, search field, groups and rows: a listbox driven from the field, in a Base UI Dialog. The rows
// are whatever the caller renders; it ranks and filters them itself.
import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { backdrop } from "./Modal";
import { Spinner } from "./ui/spinner";

type Menu = {
  label: string;
  listId: string;
  /** The callback ref that tells the menu where its rows are. */
  list: (el: HTMLDivElement | null) => void;
  active: string | null;
  setActive: (id: string) => void;
  /** How many rows can be chosen; -1 before the first look. */
  count: number;
  query: string;
  setQuery: (q: string) => void;
  close: () => void;
  input: RefObject<HTMLInputElement | null>;
};

const Context = createContext<Menu | null>(null);
const useMenu = () => useContext(Context)!;

export function CommandMenu({
  label,
  query,
  onQueryChange,
  onClose,
  onKeyDown,
  inputRef,
  children,
}: {
  label: string;
  query: string;
  onQueryChange: (q: string) => void;
  onClose: () => void;
  /** Sees every key first; preventDefault keeps the menu from acting on it. */
  onKeyDown?: (e: KeyboardEvent) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  children: ReactNode;
}) {
  const [active, setActive] = useState<string | null>(null);
  const [count, setCount] = useState(-1);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const seen = useRef("");
  /** The row the cursor was moved to, by key or mouse, since the last new text. */
  const chosen = useRef<string | null>(null);
  const listId = useId();
  // Focus goes back to whatever had it, even if Tab cannot reach it. Read before the field takes it, and given back
  // at once on closing, so that a screen the menu opened can still take focus after.
  const [before] = useState(() =>
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  useLayoutEffect(() => {
    inputRef.current?.focus();
    return () => before?.focus({ preventScroll: true });
  }, [before, inputRef]);

  // Back moves through history behind the menu: the menu closes, so that what it went to shows.
  const back = useRef(onClose);
  back.current = onClose;
  useEffect(() => {
    const onPop = () => back.current();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // iOS lays the on-screen keyboard over the page without resizing it: a phone's sheet keeps its content to what is left in
  // view. The sheet itself stays full screen, so that a height iOS reports wrongly costs only blank space.
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!popup || !view) return;
    const set = (focused: Element | EventTarget | null) => {
      // Only a focused field has a keyboard up. Without one iOS can still report the shorter height, after a rotation.
      // A pinch zoom shrinks the view too, and there the rest is reached by panning.
      const whole = !(focused instanceof HTMLInputElement) || view.scale !== 1;
      const top = whole ? 0 : view.offsetTop;
      popup.style.setProperty("--covered-top", `${top}px`);
      popup.style.setProperty(
        "--covered-bottom",
        `${whole ? 0 : Math.max(0, popup.offsetHeight - top - view.height)}px`,
      );
    };
    const fit = () => set(document.activeElement);
    const focusIn = (e: FocusEvent) => set(e.target);
    // Only the bottom: moving the content down or up here, in the middle of a tap, would put another row under the finger.
    const focusOut = (e: FocusEvent) =>
      !(e.relatedTarget instanceof HTMLInputElement) &&
      popup.style.setProperty("--covered-bottom", "0px");
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    popup.addEventListener("focusin", focusIn);
    popup.addEventListener("focusout", focusOut);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      popup.removeEventListener("focusin", focusIn);
      popup.removeEventListener("focusout", focusOut);
    };
  }, [popup]);

  // With the keyboard up, iOS scrolls the page behind on a swipe over the rows, not the rows. So the first swipe closes
  // the keyboard, and the list then scrolls as usual. A tap moves a little too, and iOS sends no click after a move that
  // was held, so for such a tap the menu makes the click.
  useEffect(() => {
    if (!popup) return;
    let from: { x: number; y: number } | undefined;
    let held = false;
    let moved = false;
    let swiped = false;
    // Decided as the finger lands: the field loses focus in the middle of the gesture that closes the keyboard.
    const start = (e: TouchEvent) => {
      moved = swiped = false;
      const at = e.touches?.[0];
      from = at && { x: at.clientX, y: at.clientY };
      const view = window.visualViewport;
      // More than a browser's own bars take: a keyboard. However far iOS has scrolled the page by then.
      const keyboard =
        view?.scale === 1 &&
        document.documentElement.clientHeight - view.height > 150;
      held =
        keyboard &&
        document.activeElement === inputRef.current &&
        e.target !== inputRef.current;
    };
    const swipe = (e: TouchEvent) => {
      if (!held) return;
      // Every move is held, or iOS starts scrolling the page.
      e.preventDefault();
      moved = true;
      const at = e.touches?.[0];
      if (
        from &&
        at &&
        Math.hypot(at.clientX - from.x, at.clientY - from.y) < 10
      )
        return;
      swiped = true;
      popup.focus({ preventScroll: true });
    };
    const end = (e: TouchEvent) => {
      if (!held || !moved || swiped || e.touches?.length) return;
      // So that no click of the browser's own can follow and open the row a second time.
      e.preventDefault();
      (e.target as Element)
        .closest<HTMLElement>('[role="option"], button, a')
        ?.click();
    };
    popup.addEventListener("touchstart", start, { passive: true });
    popup.addEventListener("touchmove", swipe, { passive: false });
    popup.addEventListener("touchend", end, { passive: false });
    return () => {
      popup.removeEventListener("touchstart", start);
      popup.removeEventListener("touchmove", swipe);
      popup.removeEventListener("touchend", end);
    };
  }, [popup, inputRef]);

  const options = () =>
    Array.from(
      list?.querySelectorAll<HTMLElement>(
        '[role="option"]:not([aria-disabled="true"])',
      ) ?? [],
    );

  // The cursor stays on its row while that row can be chosen. Only when rows come, go or change places does it start
  // again from the first one, unless it was moved to where it is.
  const settle = () => {
    if (!list) return;
    const rows = Array.from(
      list.querySelectorAll('[role="option"]'),
      (o) => o.id,
    ).join(" ");
    const same = seen.current === rows;
    seen.current = rows;
    const ids = options().map((o) => o.id);
    setCount(ids.length);
    setActive((now) =>
      now && ids.includes(now) && (same || now === chosen.current)
        ? now
        : (ids[0] ?? null),
    );
  };
  // A new text starts at the first row.
  useLayoutEffect(() => {
    seen.current = "";
    chosen.current = null;
  }, [query]);
  useLayoutEffect(settle);
  // Rows can arrive or become choosable through a render of the caller's own (a lookup that answers), which does not
  // render this menu.
  useEffect(() => {
    if (!list) return;
    const observer = new MutationObserver(settle);
    observer.observe(list, {
      childList: true,
      subtree: true,
      attributeFilter: ["aria-disabled"],
    });
    return () => observer.disconnect();
  }, [list]);
  useLayoutEffect(() => {
    if (active)
      document.getElementById(active)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const choose = (id: string) => {
    chosen.current = id;
    setActive(id);
  };
  const move = (to: (at: number, length: number) => number) => {
    const ids = options().map((o) => o.id);
    if (ids.length) choose(ids[to(ids.indexOf(active ?? ""), ids.length)]!);
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    // Keys of an open menu never reach the page's own handlers.
    if (
      [
        "ArrowDown",
        "ArrowUp",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "Enter",
        " ",
        "Escape",
        "Tab",
      ].includes(e.key)
    )
      e.stopPropagation();
    if (e.defaultPrevented) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    // The other keys drive the rows from the field or the list; a button keeps its own.
    const target = e.target as HTMLElement;
    if (
      target !== e.currentTarget &&
      target !== inputRef.current &&
      !list?.contains(target)
    )
      return;
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    if (e.key === "ArrowDown" || (ctrl && e.key.toLowerCase() === "n"))
      move((at, n) => (at + 1) % n);
    else if (e.key === "ArrowUp" || (ctrl && e.key.toLowerCase() === "p"))
      move((at, n) => (at - 1 + n) % n);
    else if (e.key === "Home" && e.ctrlKey) move(() => 0);
    else if (e.key === "End" && e.ctrlKey) move((_, n) => n - 1);
    else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      if (active) document.getElementById(active)?.click();
    } else return;
    e.preventDefault();
  };

  const menu: Menu = {
    label,
    listId,
    list: setList,
    active,
    setActive: choose,
    count,
    query,
    setQuery: onQueryChange,
    close: onClose,
    input: inputRef,
  };
  return (
    <Context.Provider value={menu}>
      {/* Escape is handled by the keys above, so that a page inside the menu can go back instead. */}
      <Dialog.Root
        open
        onOpenChange={(open, details) =>
          !open && details.reason !== "escape-key" && onClose()
        }
      >
        <Dialog.Portal>
          <Dialog.Backdrop className={backdrop} />
          {/* A full-screen sheet on a phone, upright or on its side (`sheet` in theme.css); a page or list keeps one height on a desktop, where there is room for more rows. */}
          <Dialog.Popup
            ref={setPopup}
            aria-label={label}
            aria-modal="true"
            initialFocus={inputRef}
            finalFocus={false}
            onKeyDown={keys}
            className="fixed top-[min(15vh,120px)] left-1/2 z-(--z-modal) flex w-160 max-w-[calc(100%-16px)] -translate-x-1/2 flex-col overflow-hidden rounded-3xl bg-popover text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 sheet:inset-0 sheet:pt-(--covered-top) sheet:pb-(--covered-bottom) sheet:w-auto sheet:max-w-none sheet:px-[env(safe-area-inset-left)] sheet:translate-x-0 sheet:rounded-none dialog:max-h-[min(680px,calc(100dvh-8rem))] dialog:has-[.cmd-level]:h-[min(680px,calc(100dvh-8rem))]"
          >
            {children}
            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {query.trim() && count >= 0
                ? count === 1
                  ? "1 result"
                  : `${count} results`
                : ""}
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </Context.Provider>
  );
}

export const CommandMenuInput = forwardRef(function CommandMenuInput(
  {
    prefix,
    placeholder,
    hideClose,
    "aria-label": ariaLabel,
    action,
  }: {
    prefix?: ReactNode;
    placeholder?: string;
    hideClose?: boolean;
    "aria-label"?: string;
    /** A button after the field, such as a phone's Cancel. */
    action?: ReactNode;
  },
  ref: Ref<HTMLInputElement>,
) {
  const menu = useMenu();
  // A phone on its side has the whole screen and no backdrop to tap, so it gets the button even where one is not wanted.
  const sideways = window.matchMedia?.("(height <= 500px)").matches;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-3 border-b px-4 py-3",
        action && "pt-[max(12px,env(safe-area-inset-top))] pr-2",
      )}
    >
      {prefix && (
        <span className="inline-flex shrink-0 items-center text-muted-foreground">
          {prefix}
        </span>
      )}
      <input
        ref={(el) => {
          menu.input.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        type="text"
        role="combobox"
        // At once, not a frame later as the dialog does: what is typed right after ⌘K must not be lost.
        autoFocus
        aria-expanded
        aria-controls={menu.listId}
        aria-activedescendant={menu.active ?? undefined}
        aria-autocomplete="list"
        aria-label={ariaLabel ?? menu.label}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        value={menu.query}
        onChange={(e) => menu.setQuery(e.target.value)}
        className="h-7 min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground"
      />
      {(!hideClose || sideways) && (
        <button
          type="button"
          aria-label="Close"
          onClick={menu.close}
          className="relative inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-lg border px-1.5 text-xs text-muted-foreground after:absolute after:-inset-2.5 hover:text-foreground"
        >
          {/* "Esc" is a key hint: a touch screen shows an × in its place. */}
          <span
            aria-hidden
            className="[@media(hover:none)_and_(pointer:coarse)]:hidden"
          >
            Esc
          </span>
          <X
            aria-hidden
            className="hidden size-3.5 [@media(hover:none)_and_(pointer:coarse)]:block"
          />
        </button>
      )}
      {action}
    </div>
  );
});

export function CommandMenuList({
  empty,
  loading,
  loadingLabel = "Searching…",
  children,
}: {
  /** Instead of "No results"; false for nothing at all. */
  empty?: ReactNode;
  loading?: boolean;
  loadingLabel?: string;
  children: ReactNode;
}) {
  const menu = useMenu();
  const q = menu.query.trim();
  return (
    <div
      ref={menu.list}
      id={menu.listId}
      role="listbox"
      aria-label="Results"
      tabIndex={-1}
      aria-busy={loading || undefined}
      className="min-h-0 flex-1 scroll-p-2 overflow-y-auto overscroll-contain p-2"
    >
      {children}
      {loading ? (
        <div
          aria-live="polite"
          className="flex min-h-9 items-center gap-3 px-2.5 text-sm text-muted-foreground"
        >
          <Spinner aria-hidden />
          <span>{loadingLabel}</span>
        </div>
      ) : (
        menu.count === 0 &&
        q &&
        empty !== false && (
          <div className="px-4 py-8 text-center text-sm text-balance text-muted-foreground">
            {empty ?? `No results for “${q}”.`}
          </div>
        )
      )}
    </div>
  );
}

export function CommandMenuGroup({
  heading,
  children,
}: {
  heading?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={heading ? id : undefined}>
      {heading && (
        <div
          id={id}
          aria-hidden
          className="flex h-9 items-center px-2.5 text-xs font-medium text-muted-foreground"
        >
          {heading}
        </div>
      )}
      {children}
    </div>
  );
}

export function CommandMenuItem({
  prefix,
  suffix,
  disabled,
  keepOpen,
  onSelect,
  className,
  children,
}: {
  prefix?: ReactNode;
  suffix?: ReactNode;
  disabled?: boolean;
  /** The row opens something inside the menu rather than closing it. */
  keepOpen?: boolean;
  onSelect: () => void;
  className?: string;
  children: ReactNode;
}) {
  const menu = useMenu();
  const id = useId();
  const active = menu.active === id;
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={disabled || undefined}
      className={cn(
        "flex min-h-9 cursor-pointer items-center gap-3 rounded-2xl px-2.5 text-sm select-none touch:min-h-11",
        active && "bg-accent",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
      onMouseMove={() => !active && !disabled && menu.setActive(id)}
      onClick={() => {
        if (disabled) return;
        if (!keepOpen) menu.close();
        onSelect();
      }}
    >
      {prefix && (
        <span
          aria-hidden
          className="inline-flex shrink-0 text-muted-foreground"
        >
          {prefix}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {suffix && (
        <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-muted-foreground">
          {suffix}
        </span>
      )}
    </div>
  );
}
