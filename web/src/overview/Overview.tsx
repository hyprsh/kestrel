// Overview, the home screen, in a centred column: the Needs attention card when anything does, then Downloading and
// Coming this week side by side, and on a desktop Recently added as a row of posters. A phone stacks the first two
// sections and leaves the posters to the Library. The statistics are on the Stats screen (../stats).
import { useState } from "react";
import { useRecent, useUpcoming } from "../api/upcoming";
import { useListNav } from "../keys";
import { SidePanel } from "../layout/SidePanel";
import { usePhone } from "../responsive";
import { Coming, latestTitles, RecentlyAdded } from "./ComingRecent";
import { HappeningNow, useHappeningNow } from "./HappeningNow";
import { firstThree } from "./Section";
import type { OverviewNav } from "./nav";

export function Overview({
  onOpen = () => {},
  onOpenTitle = () => {},
  onOpenAdoption = () => {},
}: {
  onOpen?: (path: string) => void;
  onOpenTitle?: (id: number) => void;
  onOpenAdoption?: () => void;
}) {
  const phone = usePhone();
  const happening = useHappeningNow(onOpen, onOpenTitle, onOpenAdoption);
  const recent = useRecent().data?.items ?? [];
  const added = phone ? [] : latestTitles(recent);
  const coming = firstThree(useUpcoming(6).data ?? []);

  // One selection runs through every row in the order the screen reads: Happening now (its Needs attention rows, then its
  // groups, then the Downloading card), Coming this week, then the Recently added posters. Enter does what clicking would.
  const [sel, setSel] = useState(0);
  const enter: (() => void)[] = [
    ...happening.enter,
    ...coming.map((c) => () => onOpenTitle(c.title_id)),
    ...added.map((r) => () => onOpenTitle(r.title_id)),
  ];
  const nav = (base: number): OverviewNav => ({ base, sel, select: setSel });
  useListNav("ov", enter.length, sel, setSel, (i) => enter[i]?.());
  const comingEnd = happening.enter.length + coming.length;
  return (
    <>
      {/* A phone's header is the panel's: the title with what runs. A desktop has the title in the content. */}
      {phone && <SidePanel title="Home" />}
      <div className="relative min-h-0 flex-1 overflow-y-auto dock-clear">
        <div className="mx-auto max-w-6xl p-4 sm:px-8 sm:py-6">
          {!phone && (
            <h1 className="mb-6 text-xl font-semibold tracking-tight">Home</h1>
          )}
          {/* The two cards go one under the other as the column narrows. */}
          <div className="@container flex flex-col gap-4">
            <HappeningNow
              model={happening}
              onOpen={onOpen}
              onOpenTitle={onOpenTitle}
              onOpenAdoption={onOpenAdoption}
              nav={nav(0)}
              beside={
                <Coming
                  onOpenTitle={onOpenTitle}
                  nav={nav(happening.enter.length)}
                />
              }
            />
            {!phone && (
              <RecentlyAdded onOpenTitle={onOpenTitle} nav={nav(comingEnd)} />
            )}
          </div>
        </div>
      </div>
    </>
  );
}
