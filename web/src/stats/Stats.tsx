// Stats, under More: the range selector, the headline figures, then Grabs per day, Indexers, the download client,
// Library quality, Storage, release groups and Requests, all for the chosen range, in a column of at most 1120px. The cards
// drop from three columns to two to one as the column narrows; a phone shows four of the figures.
import { useStats, type StatsRange } from "../api/stats";
import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { Skeleton } from "../components/Skeleton";
import { SidePanel } from "../layout/SidePanel";
import { useUrlParam } from "../place";
import { usePhone } from "../responsive";
import { ClientCard } from "./ClientCard";
import { GrabsCard, IndexersCard } from "./GrabsAndIndexers";
import { QualityCard, StorageCard } from "./LibraryCards";
import { GroupsCard, RequestsCard } from "./PeopleCards";
import { rangeOf, ranges } from "./statsText";
import { Tiles } from "./Tiles";

export function Stats() {
  const phone = usePhone();
  // The range lives in the address ("?range=7d"), so Back from a drill-down and a reload keep it; Last 30 days leaves the address clean.
  const [rangeParam, setRangeParam] = useUrlParam("range");
  const range: StatsRange =
    ranges.find((r) => r.value === rangeParam)?.value ?? "30d";
  const stats = useStats(range);
  return (
    <>
      <SidePanel
        title="Stats"
        actions={
          <Select
            size="small"
            aria-label="Range"
            value={range}
            onChange={(e) =>
              setRangeParam(e.target.value === "30d" ? null : e.target.value)
            }
            options={ranges.map((r) => ({ value: r.value, label: r.label }))}
          />
        }
      />
      {/* Relative, so the cards' hidden tables for screen readers (sr-only, absolutely placed) stay in this scroll area instead of lengthening the page. */}
      <div className="relative min-h-0 flex-1 overflow-y-auto dock-clear">
        <div className="max-w-[1120px] p-4 sm:px-8 sm:py-6">
          {stats.data ? (
            <section
              aria-label={rangeOf(range).label}
              aria-busy={stats.isPlaceholderData}
              className={`@container flex flex-col gap-4 transition-opacity ${stats.isPlaceholderData ? "opacity-60" : ""}`}
            >
              <Tiles stats={stats.data} phone={phone} />
              {/* Three columns once there is room: Grabs and the release groups take two of them, the rest one each. */}
              <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
                <div className="grid min-w-0 @2xl:col-span-2">
                  <GrabsCard stats={stats.data} />
                </div>
                <IndexersCard stats={stats.data} />
                <ClientCard stats={stats.data} />
                <QualityCard stats={stats.data} />
                <StorageCard stats={stats.data} />
                <div className="grid min-w-0 @2xl:col-span-2">
                  <GroupsCard stats={stats.data} />
                </div>
                <RequestsCard stats={stats.data} />
              </div>
            </section>
          ) : stats.isError ? (
            <Note variant="error" size="small">
              Could not load the statistics.
            </Note>
          ) : (
            <Skeleton height={phone ? 140 : 84} />
          )}
        </div>
      </div>
    </>
  );
}
