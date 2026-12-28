// One destination or action in the phone's Menu: a shadcn Item that is a button.
import type { ReactNode } from "react";
import { Badge } from "./Badge";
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
  current?: boolean;
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
  onClick: () => void;
};

export function MenuRow({
  label,
  icon,
  current,
  badge,
  badgeTone,
  badgeLabel,
  onClick,
}: Props) {
  return (
    <Item
      size="sm"
      className="min-h-11 cursor-pointer hover:bg-muted"
      variant={current ? "muted" : "default"}
      render={<button type="button" />}
      aria-current={current ? "page" : undefined}
      aria-label={badgeLabel ? `${label}, ${badgeLabel}` : undefined}
      onClick={onClick}
    >
      <ItemMedia variant="icon">{icon}</ItemMedia>
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
      </ItemContent>
      {!!badge && (
        <ItemActions>
          <Badge
            variant={
              badgeTone === "error"
                ? "error"
                : badgeTone === "warning"
                  ? "amber"
                  : "default"
            }
          >
            {badge}
          </Badge>
        </ItemActions>
      )}
    </Item>
  );
}
