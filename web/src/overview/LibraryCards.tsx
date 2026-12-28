// "Library quality" (one 100% bar per Slot, in one hue from dark to light) and "Storage" (one bar per Root folder, and how fast
// the Library grows).
import { Progress } from "../components/Progress";
import type { Stats } from "../api/stats";
import { bytesText, plural } from "../format";
import { useSlotNames } from "../library/slots";
import { StatCard } from "../layout/StatCard";
import { placePath } from "../place";
import { Drill } from "./Drill";
import { ChartTable, Legend, mark } from "./charts";
import { usedPercent } from "./Tiles";

const classes = ["Remux / BluRay", "WEB-DL", "WEBRip / lower"] as const;
const names = ["Remux or BluRay", "WEB-DL", "WEBRip or lower"];

const pct = (n: number, total: number) => `${Math.round((n / total) * 100)}%`;

export function QualityCard({ stats }: { stats: Stats }) {
  const names_ = useSlotNames();
  // Grouped by Slot, in Slot order.
  const slots = names_
    .order(stats.quality.map((q) => q.resolution))
    .map((s) => stats.quality.find((q) => q.resolution === s)!);
  return (
    <StatCard title="Library quality">
      {slots.length === 0 ? (
        <p className="text-[13px]/4 m-0 text-muted-foreground">
          No files in the Library yet.
        </p>
      ) : (
        <>
          {slots.map((q) => {
            const counts = [q.remux_bluray, q.web_dl, q.webrip_or_lower];
            const label = names_.name(q.resolution);
            return (
              <div key={q.resolution} className="flex flex-col gap-1.5">
                <div className="text-[13px]/4 flex justify-between">
                  <Drill
                    to={placePath("library", `resolution:${q.resolution}`)}
                    label={`Open ${label} in the Library`}
                    className="font-medium"
                  >
                    {label}
                  </Drill>
                  <span className="text-muted-foreground tabular-nums">
                    {plural(q.files, "file")}
                  </span>
                </div>
                <Progress
                  aria-label={`${label}: ${counts.map((n, i) => `${pct(n, q.files)} ${names[i]}`).join(", ")}`}
                  max={q.files}
                  height={12}
                  segments={counts.map((n, i) => ({
                    value: n,
                    className: mark.quality[i],
                    ariaLabel: `${names[i]}: ${n} (${pct(n, q.files)})`,
                    tooltip: (
                      <span className="flex items-center gap-2">
                        <b className="font-medium tabular-nums">{n}</b>
                        <span>{`${names[i]} · ${pct(n, q.files)}`}</span>
                      </span>
                    ),
                  }))}
                />
              </div>
            );
          })}
          <Legend
            items={classes.map((label, i) => ({
              label,
              className: mark.quality[i],
            }))}
          />
          {stats.below_cutoff > 0 && (
            <p className="text-xs m-0 text-muted-foreground">{`${plural(stats.below_cutoff, "file")} below their Profile's cutoff: Upgrades wanted.`}</p>
          )}
          <ChartTable
            caption="Library quality"
            head={["Version", "Files", ...names]}
            rows={slots.map((q) => [
              names_.name(q.resolution),
              q.files,
              q.remux_bluray,
              q.web_dl,
              q.webrip_or_lower,
            ])}
          />
        </>
      )}
    </StatCard>
  );
}

/** "Growing ~45 GB a week · Series take 82%": the parts that can be said. Null when none can. */
export function growthLine(s: Stats["storage"]): string | null {
  const parts = [
    s.growth_bytes_per_week !== null &&
      `Growing ~${bytesText(s.growth_bytes_per_week)} a week`,
    s.series_share !== null &&
      `Series take ${Math.round(s.series_share * 100)}%`,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

export function StorageCard({ stats }: { stats: Stats }) {
  const { disks } = stats.storage;
  const line = growthLine(stats.storage);
  return (
    <StatCard title="Storage">
      {disks.length === 0 ? (
        <p className="text-[13px]/4 m-0 text-muted-foreground">
          No Root folder could be read.
        </p>
      ) : (
        disks.map((d) => {
          const used = usedPercent(d.free_bytes, d.total_bytes);
          return (
            <div key={d.path} className="flex flex-col gap-1.5">
              <div className="text-[13px]/4 flex justify-between gap-2">
                <span className="font-mono text-xs truncate" title={d.path}>
                  {d.path}
                </span>
                <span className="whitespace-nowrap text-muted-foreground tabular-nums">{`${bytesText(d.free_bytes)} free of ${bytesText(d.total_bytes)}`}</span>
              </div>
              <Progress
                value={used}
                height={8}
                type={used >= 95 ? "error" : used >= 80 ? "warning" : "default"}
                aria-label={`${d.path}: ${used}% used`}
              />
            </div>
          );
        })
      )}
      {line && <span className="text-xs text-muted-foreground">{line}</span>}
    </StatCard>
  );
}
