// The health checks under their group titles: three columns of rows on a wide window, one on a narrow one.
import { TileRow } from "./HealthTile";
import type { HealthGroup } from "./tiles";

export function HealthGroups({ groups }: { groups: HealthGroup[] }) {
  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-3">
      {groups.map((g) => (
        <div key={g.title} className="min-w-0">
          <h4 className="text-sm mb-1 px-3 font-medium text-muted-foreground">
            {g.title}
          </h4>
          <ul className="flex flex-col gap-0.5">
            {g.tiles.map((t) => (
              <TileRow key={t.key} tile={t} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
