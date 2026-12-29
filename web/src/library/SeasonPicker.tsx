// chrome: domain-visual
import { useEffect, useRef } from "react";
import { Button } from "../components/Button";
import { usePhone } from "../responsive";
import { seasonName } from "./episodes";

/** A Series' page: one round button per season, in the Settings' order, which shows that season. */
export function SeasonPicker({
  seasons,
  picked,
  onPick,
}: {
  seasons: number[];
  picked: number;
  onPick: (season: number) => void;
}) {
  // The picked season's button is brought into the row. Only the row scrolls: scrollIntoView would move the page too.
  const phone = usePhone();
  const row = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const box = row.current;
    const button = pressed.current;
    if (!box || !button) return;
    const a = box.getBoundingClientRect();
    const b = button.getBoundingClientRect();
    if (b.left < a.left) box.scrollLeft += b.left - a.left;
    else if (b.right > a.right) box.scrollLeft += b.right - a.right;
  }, [picked]);
  return (
    <div
      ref={row}
      role="group"
      aria-label="Season"
      // Room for the focus ring, which the sideways scroll would otherwise clip.
      className="-m-1 flex shrink-0 gap-2 overflow-x-auto p-1"
    >
      {seasons.map((n) => (
        <Button
          key={n}
          variant={n === picked ? "default" : "secondary"}
          aria-label={seasonName(n)}
          aria-pressed={n === picked}
          onClick={() => onPick(n)}
          className="h-11 min-w-11 shrink-0 rounded-full"
          ref={n === picked ? pressed : undefined}
        >
          {n === 0 ? "Specials" : phone ? `S${n}` : `Season ${n}`}
        </Button>
      ))}
    </div>
  );
}
