// A row for one thing, on the look of shadcn's Item: left slot, content, controls on the right. `as="button"` makes the
// whole row clickable, `detail` makes it a disclosure, and `onReorder` on the list gives each row a handle that is both
// a menu and a drag grip.
import type { BaseUIEvent } from "@base-ui/react/types";
import { ChevronDown, GripVertical } from "lucide-react";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Menu, MenuButton, MenuContainer, MenuItem } from "./Menu";

type Action = "up" | "down" | "top" | "bottom";
type Drag = {
  from: number;
  target: number | null;
  side: "before" | "after" | null;
  dy: number;
};
type Reorder = {
  index: number;
  count: number;
  drag: Drag | null;
  act: (action: Action, name: string, handle: HTMLElement | null) => void;
  key: (step: number, name: string, handle: HTMLElement) => void;
  startDrag: (e: ReactPointerEvent<HTMLElement>, name: string) => void;
};

const InList = createContext(false);
const Row = createContext<Reorder | null>(null);

/** Where a menu action puts the row at `index` of `count`, or null when it does not apply. */
function target(index: number, count: number, action: Action): number | null {
  if (action === "up") return index > 0 ? index - 1 : null;
  if (action === "down") return index < count - 1 ? index + 1 : null;
  if (action === "top") return index > 0 ? 0 : null;
  return index < count - 1 ? count - 1 : null;
}

/** A row's text for its name, without the parts hidden from assistive tech. */
function text(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof Element) || node.getAttribute("aria-hidden") === "true")
    return "";
  const inner = [...node.childNodes].map(text).join("");
  return /^(DIV|P|LI|UL|OL|H[1-6]|BR)$/.test(node.tagName)
    ? ` ${inner} `
    : inner;
}

function rowName(el: Element | null): string {
  if (!el) return "";
  const title = el.querySelector("[data-entity-title]");
  return (title ? text(title) : text(el)).replace(/\s+/g, " ").trim();
}

const actions: [Action, string][] = [
  ["up", "Move Up"],
  ["down", "Move Down"],
  ["top", "Move to Top"],
  ["bottom", "Move to Bottom"],
];

function Handle({
  row,
  labelId,
  label,
  disabled,
}: {
  row: Reorder;
  labelId: string;
  label?: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [read, setRead] = useState("");
  useLayoutEffect(() => {
    if (label != null) return;
    const now = rowName(document.getElementById(labelId));
    if (now !== read) setRead(now);
  });
  const name = label ?? read;
  const title = `Move ${name || "Row"}`;
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (
      disabled ||
      !e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      (e.key !== "ArrowUp" && e.key !== "ArrowDown")
    )
      return;
    // Also at an end of the list, so that neither the browser's shortcut nor the menu takes it.
    e.preventDefault();
    (e as BaseUIEvent<typeof e>).preventBaseUIHandler();
    row.key(e.key === "ArrowUp" ? -1 : 1, name, e.currentTarget);
  };
  return (
    <div className="relative z-1 -mr-2 -ml-1 flex shrink-0">
      <MenuContainer position="bottom-start">
        <MenuButton
          unstyled
          ref={ref}
          disabled={disabled}
          aria-label={title}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          className="flex size-6 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground outline-ring hover:bg-muted hover:text-foreground focus-visible:outline-2 pointer-coarse:size-11"
          onKeyDown={onKeyDown}
          onPointerDown={(e: ReactPointerEvent<HTMLElement>) => {
            if (!disabled && e.button === 0) row.startDrag(e, name);
          }}
        >
          <GripVertical aria-hidden className="size-4" />
        </MenuButton>
        <Menu aria-label={title}>
          {actions.map(([action, words]) => (
            <MenuItem
              key={action}
              disabled={
                disabled || target(row.index, row.count, action) === null
              }
              onSelect={() => row.act(action, name, ref.current)}
            >
              {words}
            </MenuItem>
          ))}
        </Menu>
      </MenuContainer>
    </div>
  );
}

function Content({
  title,
  description,
  fill,
  className,
  children,
  ...rest
}: Omit<HTMLAttributes<HTMLDivElement>, "title"> & {
  title?: ReactNode;
  description?: ReactNode;
  fill?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-0.5",
        fill && "flex-auto",
        className,
      )}
      {...rest}
    >
      {title !== undefined && (
        <div data-entity-title="" className="truncate text-sm font-medium">
          {title}
        </div>
      )}
      {description !== undefined && (
        <div className="truncate text-sm text-muted-foreground">
          {description}
        </div>
      )}
      {children}
    </div>
  );
}

type Props = Omit<HTMLAttributes<HTMLElement>, "onClick"> & {
  as?: "div" | "li" | "button";
  left?: ReactNode;
  right?: ReactNode;
  leftClassName?: string;
  rightClassName?: string;
  /** The left slot holds a control, which does not name an expandable row. */
  leftControl?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  /** The keyboard cursor of a j/k list. */
  current?: boolean;
  detail?: ReactNode;
  expanded?: boolean;
  defaultExpanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Names the row's drag handle, instead of its title. */
  reorderLabel?: string;
};

const rowShade = "relative flex min-w-0 list-none items-center gap-4 p-4";
const cover =
  "absolute inset-0 z-0 m-0 size-full cursor-pointer rounded-[inherit] border-0 bg-transparent p-0 outline-ring transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed";
const leftShade = "flex min-w-0 flex-auto items-center gap-3";
/** Under a cover button only the controls in a slot take the pointer. */
const throughCover =
  "pointer-events-none [&_a]:pointer-events-auto [&_a]:relative [&_a]:z-1 [&_button]:pointer-events-auto [&_button]:relative [&_button]:z-1";
const rightShade =
  "relative z-1 flex shrink-0 items-center gap-2 text-sm text-muted-foreground";
const marker = "bg-muted/50 shadow-[inset_2px_0_0_var(--foreground)]";

function dragged(row: Reorder | null, style: React.CSSProperties | undefined) {
  if (!row) return { attrs: {}, shade: "" };
  const attrs: { "data-entity-index": number; style?: React.CSSProperties } = {
    "data-entity-index": row.index,
  };
  let shade = "";
  if (row.drag?.from === row.index) {
    shade = "pointer-events-none z-2 bg-card shadow-lg";
    attrs.style = { ...style, transform: `translateY(${row.drag.dy}px)` };
  } else if (row.drag?.target === row.index) {
    shade =
      row.drag.side === "before"
        ? "shadow-[inset_0_2px_0_var(--primary)]"
        : "shadow-[inset_0_-2px_0_var(--primary)]";
  }
  return { attrs, shade };
}

function Plain({
  as,
  left,
  right,
  leftClassName,
  leftControl: _____,
  rightClassName,
  onClick,
  disabled,
  current,
  detail: _,
  expanded: __,
  defaultExpanded: ___,
  onExpandedChange: ____,
  reorderLabel,
  className,
  children,
  style,
  ...rest
}: Props) {
  const inList = useContext(InList);
  const row = useContext(Row);
  const ref = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const [hasControls, setHasControls] = useState(false);
  const asButton = as === "button";
  useLayoutEffect(() => {
    if (!asButton || !ref.current) return;
    const found = !!ref.current.querySelector(
      ":scope > [data-entity-slot] :is(a[href], button, input, select, textarea)",
    );
    if (found !== hasControls) setHasControls(found);
  });
  const Tag = (as === "li" || (inList && as !== "div") ? "li" : "div") as "div";
  const { attrs, shade } = dragged(row, style);
  return (
    <Tag
      ref={ref}
      data-entity=""
      aria-current={current ? "true" : undefined}
      // A button row is clicked through its cover button; any other row, such as an option of a listbox, on itself.
      onClick={
        asButton || disabled
          ? undefined
          : (onClick as ((e: MouseEvent) => void) | undefined)
      }
      style={style}
      className={cn(
        rowShade,
        current && marker,
        disabled && "opacity-60",
        shade,
        className,
      )}
      {...rest}
      {...attrs}
    >
      {row && (
        <Handle
          row={row}
          labelId={labelId}
          label={reorderLabel}
          disabled={disabled}
        />
      )}
      {asButton && (
        <button
          type="button"
          data-entity-cover=""
          className={cover}
          onClick={onClick}
          disabled={disabled}
          aria-labelledby={hasControls ? undefined : labelId}
          aria-hidden={hasControls ? "true" : undefined}
          tabIndex={hasControls ? -1 : undefined}
        />
      )}
      <div
        id={labelId}
        data-entity-slot=""
        className={cn(leftShade, asButton && throughCover, leftClassName)}
      >
        {left}
        {children}
      </div>
      {right && (
        <div data-entity-slot="" className={cn(rightShade, rightClassName)}>
          {right}
        </div>
      )}
    </Tag>
  );
}

function Expandable({
  as,
  left,
  right,
  leftClassName,
  leftControl,
  rightClassName,
  onClick,
  disabled,
  current,
  detail,
  expanded,
  defaultExpanded,
  onExpandedChange,
  reorderLabel,
  className,
  children,
  style,
  ...rest
}: Props) {
  const inList = useContext(InList);
  const row = useContext(Row);
  const id = useId();
  const [own, setOwn] = useState(!!defaultExpanded);
  const open = expanded ?? own;
  const labelId = `${id}-label`;
  const detailId = `${id}-detail`;
  const Tag = (as === "li" || (inList && as !== "div") ? "li" : "div") as "div";
  const { attrs, shade } = dragged(row, style);
  return (
    <Tag
      aria-current={current ? "true" : undefined}
      style={style}
      className={cn("relative min-w-0 list-none", shade, className)}
      {...rest}
      {...attrs}
    >
      <div
        data-entity=""
        className={cn(rowShade, current && marker, disabled && "opacity-60")}
      >
        {row && (
          <Handle
            row={row}
            labelId={labelId}
            label={reorderLabel}
            disabled={disabled}
          />
        )}
        <button
          type="button"
          data-entity-cover=""
          className={cover}
          disabled={disabled}
          aria-expanded={open}
          aria-controls={detailId}
          aria-labelledby={labelId}
          onClick={(e) => {
            onClick?.(e);
            setOwn(!open);
            onExpandedChange?.(!open);
          }}
        />
        <div
          id={leftControl ? undefined : labelId}
          className={cn(leftShade, throughCover, leftClassName)}
        >
          {left}
          {leftControl ? (
            <div id={labelId} className="contents">
              {children}
            </div>
          ) : (
            children
          )}
        </div>
        {right && (
          <div className={cn(rightShade, throughCover, rightClassName)}>
            {right}
          </div>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "pointer-events-none relative size-4 shrink-0 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
        />
      </div>
      <div
        id={detailId}
        hidden={!open}
        className="px-4 pb-4 text-sm text-muted-foreground"
      >
        {detail}
      </div>
    </Tag>
  );
}

/** The list's children with a Fragment's children in its place: a Fragment of rows is rows. */
function rows(
  children: ReactNode,
  prefix: string,
  out: { el: ReactNode; key: string }[] = [],
) {
  for (const c of Children.toArray(children)) {
    if (isValidElement(c) && c.type === Fragment)
      rows(
        (c as ReactElement<{ children?: ReactNode }>).props.children,
        `${prefix}${c.key}/`,
        out,
      );
    else
      out.push({
        el: c,
        key: prefix + (isValidElement(c) && c.key != null ? c.key : out.length),
      });
  }
  return out;
}

const listShade =
  "m-0 list-none divide-y overflow-hidden rounded-2xl border bg-card p-0";

type ListProps = HTMLAttributes<HTMLUListElement> & {
  /** Makes the rows movable. The list never reorders itself: the app moves the item in its data. */
  onReorder?: (from: number, to: number) => void;
};

/** A drag starts after this many px, so that a click on the handle still opens its menu. */
const SLOP = 4;

function ReorderList({ onReorder, className, children, ...rest }: ListProps) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const [said, setSaid] = useState({ text: "", n: 0 });
  const all = rows(children, "");
  const count = all.filter((r) => isValidElement(r.el)).length;
  const refocus = useRef<HTMLElement | null>(null);
  // A keyed DOM move can drop focus from the moved row's handle, so it is given back after the render.
  useLayoutEffect(() => {
    const el = refocus.current;
    refocus.current = null;
    if (el?.isConnected && document.activeElement !== el) el.focus();
  });

  const move = (from: number, to: number | null, name: string) => {
    if (
      to === null ||
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= count ||
      to >= count
    )
      return;
    onReorder?.(from, to);
    setSaid((s) => ({
      text: `${name || "Row"} moved to position ${to + 1} of ${count}`,
      n: s.n + 1,
    }));
  };

  const startDrag = (
    from: number,
    e: ReactPointerEvent<HTMLElement>,
    name: string,
  ) => {
    const handle = e.currentTarget;
    const list = handle.closest("ul");
    const row = handle.closest("[data-entity-index]");
    const { clientX: x0, clientY: y0 } = e;
    let active = false;
    let over: number | null = null;
    const stop = new AbortController();
    const at = (ev: PointerEvent) => {
      const hit = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest("[data-entity-index]");
      return hit && hit.closest("ul") === list
        ? Number(hit.getAttribute("data-entity-index"))
        : null;
    };
    const finish = (commit: boolean) => {
      stop.abort();
      if (active) {
        row?.removeAttribute("inert");
        refocus.current = handle;
        // The release that ends a drag must not also open the handle's menu.
        const swallow = (ev: Event) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        document.addEventListener("click", swallow, true);
        setTimeout(
          () => document.removeEventListener("click", swallow, true),
          0,
        );
        if (commit) move(from, over, name);
      }
      setDrag(null);
    };
    const { signal } = stop;
    document.addEventListener(
      "pointermove",
      (ev) => {
        if (!active) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < SLOP) return;
          active = true;
          row?.setAttribute("inert", "");
          window.getSelection()?.removeAllRanges();
        }
        const hovered = at(ev);
        over = hovered !== null && hovered !== from ? hovered : null;
        setDrag({
          from,
          target: over,
          side: over === null ? null : over > from ? "after" : "before",
          dy: ev.clientY - y0,
        });
      },
      { signal },
    );
    document.addEventListener("pointerup", () => finish(true), { signal });
    document.addEventListener("pointercancel", () => finish(false), { signal });
    document.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key !== "Escape") return;
        ev.stopPropagation();
        finish(false);
      },
      { signal, capture: true },
    );
  };

  let index = -1;
  return (
    <>
      <InList.Provider value={true}>
        <ul
          role="list"
          className={cn(
            listShade,
            drag && "cursor-grabbing select-none",
            className,
          )}
          {...rest}
        >
          {all.map(({ el, key }) => {
            if (!isValidElement(el)) return el;
            const i = ++index;
            const row: Reorder = {
              index: i,
              count,
              drag,
              act: (action, name, handle) => {
                refocus.current = handle;
                move(i, target(i, count, action), name);
              },
              key: (step, name, handle) => {
                if (i + step < 0 || i + step >= count) return;
                refocus.current = handle;
                move(i, i + step, name);
              },
              startDrag: (e, name) => startDrag(i, e, name),
            };
            return (
              <Row.Provider key={key} value={row}>
                {el}
              </Row.Provider>
            );
          })}
        </ul>
      </InList.Provider>
      {/* A no-break space on every other message, so that repeating one is announced again. */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {said.text && said.text + (said.n % 2 ? "" : "\u00a0")}
      </div>
    </>
  );
}

function List(props: ListProps) {
  if (props.onReorder) return <ReorderList {...props} />;
  const { className, onReorder: _, ...rest } = props;
  return (
    <InList.Provider value={true}>
      <ul role="list" className={cn(listShade, className)} {...rest} />
    </InList.Provider>
  );
}

function EntityRow(props: Props) {
  const has =
    props.detail !== undefined &&
    props.detail !== null &&
    props.detail !== false;
  return has ? <Expandable {...props} /> : <Plain {...props} />;
}

export const Entity = Object.assign(EntityRow, { Content, List });
export { Content as EntityContent, List as EntityList };
