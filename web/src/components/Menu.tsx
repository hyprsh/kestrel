// Menus on Base UI's Menu with shadcn's surface: a container and its button, the items, and the "…" and split buttons.
import { Menu as Base } from "@base-ui/react/menu";
import { Check, ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import type { BaseUIEvent } from "@base-ui/react/types";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./Button";

type Position = "bottom-start" | "bottom-end" | "top-start" | "top-end";

/** Which side and edge the list opens at, set by the container. */
const Place = createContext<Position>("bottom-start");
const Toggle = createContext(() => {});
/** The container's button, and whether the list is closing because an item was chosen. */
const Back = createContext<{
  trigger: RefObject<HTMLElement | null>;
  chosen: RefObject<boolean>;
}>({ trigger: { current: null }, chosen: { current: false } });
/** Whether a `Menu` is the list of a submenu. */
const InSub = createContext(false);

const surface =
  "max-h-(--available-height) max-w-[min(320px,calc(100vw-16px))] min-w-48 overflow-y-auto rounded-3xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95";
const row =
  "flex w-full cursor-default items-center gap-2 rounded-2xl px-3 py-2 text-left text-sm select-none touch:min-h-11 outline-none data-highlighted:bg-accent data-disabled:opacity-50";

/** Keys an open list handles itself; they never reach the page's own handlers. */
const KEYS = [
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
];
function keepKeys(e: KeyboardEvent) {
  if (
    KEYS.includes(e.key) ||
    (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey)
  )
    e.stopPropagation();
}

function Container({
  position = "bottom-start",
  className,
  onOpenChange,
  children,
}: {
  position?: Position;
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLDivElement>(null);
  const chosen = useRef(false);
  const back = useMemo(
    () => ({
      get trigger() {
        return {
          current:
            trigger.current?.querySelector<HTMLElement>(
              ":scope > [data-menu-trigger]",
            ) ?? null,
        };
      },
      chosen,
    }),
    [],
  );
  const change = (next: boolean) => {
    if (next) chosen.current = false;
    setOpen(next);
    onOpenChange?.(next);
  };
  return (
    <Base.Root modal={false} open={open} onOpenChange={change}>
      <Toggle.Provider value={() => change(!open)}>
        <Back.Provider value={back}>
          <Place.Provider value={position}>
            <div ref={trigger} className={cn("inline-flex", className)}>
              {children}
            </div>
          </Place.Provider>
        </Back.Provider>
      </Toggle.Provider>
    </Base.Root>
  );
}

/** The pointer opens the list on the click itself, not a frame after the press as Base UI does. */
function usePointer() {
  const toggle = useContext(Toggle);
  return {
    onMouseDown: (e: BaseUIEvent<MouseEvent>) => e.preventBaseUIHandler(),
    onClick: (e: BaseUIEvent<MouseEvent>) => {
      // A click with no pointer (the keyboard) stays Base UI's, which focuses the first item.
      if (e.detail === 0) return;
      e.preventBaseUIHandler();
      toggle();
    },
  };
}

type TriggerProps = ButtonProps & {
  /** A plain button around its own content. */
  unstyled?: boolean;
  showChevron?: boolean;
  /** A count pinned to the corner, and what it means. */
  badge?: number;
  badgeLabel?: string;
};

const MenuButton = forwardRef(function MenuButton(
  { unstyled, showChevron, badge, badgeLabel, ...props }: TriggerProps,
  ref: Ref<HTMLButtonElement>,
) {
  const pointer = usePointer();
  if (unstyled) {
    const { children, typeName: _, ...rest } = props;
    return (
      <Base.Trigger
        ref={ref}
        data-menu-trigger=""
        {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}
        {...pointer}
      >
        {children}
      </Base.Trigger>
    );
  }
  const count = badge ? badge : undefined;
  const name =
    count && props["aria-label"]
      ? `${props["aria-label"]}, ${badgeLabel ?? count}`
      : props["aria-label"];
  return (
    <Base.Trigger
      ref={ref}
      data-menu-trigger=""
      disabled={props.disabled}
      {...pointer}
      render={
        <Button
          {...props}
          aria-label={name}
          className={cn(count && "relative", props.className)}
          suffix={
            showChevron ? (
              <ChevronDown aria-hidden className="size-4" />
            ) : (
              props.suffix
            )
          }
        >
          {props.children}
          {count !== undefined && (
            <span
              aria-hidden
              className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground"
            >
              {count}
            </span>
          )}
        </Button>
      }
    />
  );
});

type ListProps = {
  width?: number;
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
};

/** The popup list, of a container or of a submenu. */
function List({ width, className, children, ...rest }: ListProps) {
  const position = useContext(Place);
  const { chosen } = useContext(Back);
  const sub = useContext(InSub);
  const toggle = useContext(Toggle);
  const [side, align] = position.split("-") as [
    "bottom" | "top",
    "start" | "end",
  ];
  const style: CSSProperties = { width };
  return (
    <Base.Portal>
      <Base.Positioner
        side={sub ? "right" : side}
        align={sub ? "start" : align}
        sideOffset={sub ? 2 : 8}
        className="isolate z-(--z-menu) outline-none"
      >
        <Base.Popup
          style={style}
          onKeyDown={(e) => {
            // ⌘K / Ctrl+K opens the command menu, which this list would otherwise cover.
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")
              toggle();
            keepKeys(e);
          }}
          finalFocus={() => !chosen.current}
          className={cn(surface, className)}
          {...rest}
        >
          <InSub.Provider value={false}>{children}</InSub.Provider>
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

export type MenuItemProps = {
  onSelect?: () => void;
  onClick?: (e: MouseEvent) => void;
  disabled?: boolean;
  /** A line under the label; read as the item's description, not part of its name. */
  description?: ReactNode;
  prefix?: ReactNode;
  /** Extra text or a control at the end; hidden from assistive technology. */
  suffix?: ReactNode;
  checked?: boolean;
  /** With `checked`: one of several (`radio`), else its own on/off (`checkbox`). */
  role?: "radio" | "checkbox";
  type?: "error";
  href?: string;
  target?: string;
  rel?: string;
  title?: string;
  className?: string;
  keepOpen?: boolean;
  /** The screen that is shown, in a menu of screens. */
  current?: boolean;
  children: ReactNode;
};

function content(
  { prefix, suffix, description, checked, children }: MenuItemProps,
  descId: string,
) {
  return (
    <>
      {checked !== undefined && (
        <span
          data-check=""
          aria-hidden
          className="flex size-4 shrink-0 items-center justify-center"
        >
          {checked && <Check className="size-4" />}
        </span>
      )}
      {prefix && (
        <span aria-hidden className="flex shrink-0">
          {prefix}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span data-label="" className="block">
          {children}
        </span>
        {description && (
          <span
            id={descId}
            aria-hidden
            className="block text-xs text-muted-foreground"
          >
            {description}
          </span>
        )}
      </span>
      {suffix && (
        <span
          aria-hidden
          className="ml-2 flex shrink-0 items-center text-muted-foreground"
        >
          {suffix}
        </span>
      )}
    </>
  );
}

export function MenuItem(props: MenuItemProps) {
  const {
    onSelect,
    onClick,
    disabled,
    description,
    checked,
    role,
    type,
    href,
    target,
    rel,
    title,
    className,
    keepOpen,
    current,
  } = props;
  const descId = useId();
  const back = useContext(Back);
  const closes = !keepOpen && !(checked !== undefined && role !== "radio");
  const shared = {
    title,
    "aria-describedby": description ? descId : undefined,
    "aria-current": current ? ("page" as const) : undefined,
    className: cn(
      row,
      "aria-[current=page]:bg-muted aria-[current=page]:font-medium",
      type === "error" && "text-destructive",
      className,
    ),
    onClick: (e: MouseEvent) => {
      if (disabled) return;
      onClick?.(e);
      // Back to the button before the action runs, so a dialog it opens takes focus from there and returns it there.
      if (closes) {
        back.chosen.current = true;
        back.trigger.current?.focus();
      }
      onSelect?.();
    },
  };
  if (href !== undefined) {
    return (
      <Base.LinkItem
        href={disabled ? undefined : href}
        target={target}
        rel={rel}
        aria-disabled={disabled || undefined}
        closeOnClick
        {...shared}
      >
        {content(props, descId)}
      </Base.LinkItem>
    );
  }
  const checkable = checked !== undefined;
  return (
    <Base.Item
      disabled={disabled}
      // A checkbox item stays open, so several can be chosen.
      closeOnClick={closes}
      {...(checkable
        ? {
            role: role === "radio" ? "menuitemradio" : "menuitemcheckbox",
            "aria-checked": checked,
          }
        : {})}
      {...shared}
    >
      {content(props, descId)}
    </Base.Item>
  );
}

export function MenuDivider() {
  return <Base.Separator className="-mx-1.5 my-1.5 h-px bg-border" />;
}

export function MenuSection({
  title,
  children,
}: {
  title?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Base.Group>
      <Base.GroupLabel className="px-3 py-1.5 text-xs text-muted-foreground">
        {title}
      </Base.GroupLabel>
      {children}
    </Base.Group>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return (
    <Base.SubmenuRoot>
      <InSub.Provider value={true}>{children}</InSub.Provider>
    </Base.SubmenuRoot>
  );
}

function SubTrigger({
  prefix,
  children,
}: {
  prefix?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Base.SubmenuTrigger className={cn(row, "data-popup-open:bg-accent")}>
      {prefix && (
        <span aria-hidden className="flex shrink-0">
          {prefix}
        </span>
      )}
      <span className="flex-1">{children}</span>
      <ChevronRight aria-hidden className="size-4" />
    </Base.SubmenuTrigger>
  );
}

export const Menu = Object.assign(List, {
  Container,
  Button: MenuButton,
  Item: MenuItem,
  Divider: MenuDivider,
  Section: MenuSection,
  Sub,
  SubTrigger,
});
export const MenuContainer = Container;
export { MenuButton };

type DotsProps = {
  "aria-label": string;
  size?: "tiny" | "small" | "medium";
  width?: number;
  position?: Position;
  disabled?: boolean;
  tabIndex?: number;
  onFocus?: ButtonProps["onFocus"];
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
};

/** A "more actions" menu behind a three-dot button. */
export function DotsMenu({
  size = "small",
  width,
  position = "bottom-end",
  disabled,
  tabIndex,
  onFocus,
  onOpenChange,
  children,
  ...rest
}: DotsProps) {
  return (
    <Container position={position} onOpenChange={onOpenChange}>
      <MenuButton
        svgOnly
        variant="tertiary"
        size={size}
        disabled={disabled}
        tabIndex={tabIndex}
        onFocus={onFocus}
        {...rest}
      >
        <Ellipsis aria-hidden />
      </MenuButton>
      <List width={width}>{children}</List>
    </Container>
  );
}

export type SplitItem = {
  title: string;
  description?: string;
  disabled?: boolean;
  onSelect: () => void;
};

/** A default action, and a chevron that opens the related ones. */
export function SplitButton({
  buttonProps,
  menuButtonLabel,
  menuAlignment = "bottom-start",
  menuItems,
  children,
}: {
  buttonProps: ButtonProps;
  menuButtonLabel: string;
  menuAlignment?: "bottom-start" | "bottom-end";
  menuItems: SplitItem[];
  children: ReactNode;
}) {
  return (
    <Container position={menuAlignment} className="gap-px">
      <Button
        {...buttonProps}
        variant="primary"
        className="flex-1 rounded-r-md"
      >
        {children}
      </Button>
      <MenuButton
        svgOnly
        variant="primary"
        size={buttonProps.size}
        aria-label={menuButtonLabel}
        className="rounded-l-md"
      >
        <ChevronDown aria-hidden />
      </MenuButton>
      <List>
        {menuItems.map((m) => (
          <MenuItem
            key={m.title}
            description={m.description}
            disabled={m.disabled}
            onSelect={m.onSelect}
          >
            {m.title}
          </MenuItem>
        ))}
      </List>
    </Container>
  );
}
