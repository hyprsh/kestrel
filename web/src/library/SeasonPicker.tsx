// chrome: domain-visual
import { Button } from "../components/Button";
import { seasonName } from "./episodes";

/** A phone's Series page: one round button per season, in the table's order, which shows that season. */
export function SeasonPicker({
  seasons,
  picked,
  onPick,
}: {
  seasons: number[];
  picked: number;
  onPick: (season: number) => void;
}) {
  return (
    <div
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
          ref={
            n === picked
              ? (el) =>
                  el?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
              : undefined
          }
        >
          {n === 0 ? "Specials" : `S${n}`}
        </Button>
      ))}
    </div>
  );
}
