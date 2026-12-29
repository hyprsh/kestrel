// One row of the phone's More screen: a shadcn Item that is a button, with a chevron when it opens a screen.
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { StatusDot } from "./StatusDot";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "./ui/item";

type Props = {
  label: string;
  icon: ReactNode;
  /** How the screen stands, under its name: Health's verdict. */
  status?: { text: string; dot: "success" | "warning" | "error" };
  /** An action done here (Log Out), not a screen to open: no chevron. */
  action?: boolean;
  onClick: () => void;
};

export function MenuRow({ label, icon, status, action, onClick }: Props) {
  return (
    <Item
      size="sm"
      variant="muted"
      className="min-h-11 cursor-pointer text-left"
      render={<button type="button" />}
      aria-label={status ? `${label}, ${status.text}` : label}
      onClick={onClick}
    >
      <ItemMedia variant="icon">{icon}</ItemMedia>
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
        {status && (
          <span className="text-sm text-muted-foreground">{status.text}</span>
        )}
      </ItemContent>
      <ItemActions>
        {status && (
          <StatusDot state={status.dot} label={false} aria-hidden="true" />
        )}
        {!action && (
          <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
        )}
      </ItemActions>
    </Item>
  );
}
