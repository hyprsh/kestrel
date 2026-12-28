// Opens and closes the rest of a list.
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";

export function ShowMore({
  expanded,
  moreLabel,
  lessLabel,
  onClick,
}: {
  expanded: boolean;
  moreLabel: string;
  lessLabel: string;
  onClick: () => void;
}) {
  return (
    <div className="flex justify-center">
      <Button
        variant="tertiary"
        size="small"
        aria-expanded={expanded}
        onClick={onClick}
        suffix={
          <ChevronDown
            aria-hidden
            className={cn(
              "size-4 transition-transform",
              expanded && "rotate-180",
            )}
          />
        }
      >
        {expanded ? lessLabel : moreLabel}
      </Button>
    </div>
  );
}
