// Overview, the home screen: "Happening now" (the Needs attention card when anything does, then the Downloading and
// Searching cards side by side), Recently added, Recent requests and Coming this week, in a column of at most 1120px. Every
// section is the same card (NowCard) but a phone's posters. A phone shows Recently added as posters and Coming this week
// before Recent requests. The statistics are on the Stats screen (../stats).
import { useState } from "react";
import { useRecentRequests } from "../api/requests";
import { useRecent, useUpcoming } from "../api/upcoming";
import { useListNav } from "../keys";
import { SidePanel } from "../layout/SidePanel";
import { usePhone } from "../responsive";
import { Coming, RecentlyAdded } from "./ComingRecent";
import { HappeningNow, useHappeningNow } from "./HappeningNow";
import { RecentRequests } from "./RecentRequests";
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
  // A phone's row of posters scrolls sideways, so it holds them all.
  const recentItems = phone ? recent : firstThree(recent);
  const requests = firstThree(useRecentRequests().data?.items ?? []);
  const coming = firstThree(useUpcoming(6).data ?? []);

  // One selection runs through every row in the order the screen reads: Happening now (its Needs attention rows, then its
  // groups, then the Downloading card, then the Searching card), then the row under it left to right: Recently added, Recent
  // requests, Coming this week (a phone shows Coming this week before Recent requests). Enter does what clicking would.
  const [sel, setSel] = useState(0);
  const openRequests = requests.map(
    (r) => () => r.title_id != null && onOpenTitle(r.title_id),
  );
  const openComing = coming.map((c) => () => onOpenTitle(c.title_id));
  const enter: (() => void)[] = [
    ...happening.enter,
    ...recentItems.map((r) => () => onOpenTitle(r.title_id)),
    ...(phone
      ? [...openComing, ...openRequests]
      : [...openRequests, ...openComing]),
  ];
  const nav = (base: number): OverviewNav => ({ base, sel, select: setSel });
  useListNav("ov", enter.length, sel, setSel, (i) => enter[i]?.());
  const happeningEnd = happening.enter.length;
  const recentEnd = happeningEnd + recentItems.length;
  const comingStart = phone ? recentEnd : recentEnd + requests.length;
  const requestsStart = phone ? recentEnd + coming.length : recentEnd;
  const comingCard = (
    <Coming onOpenTitle={onOpenTitle} nav={nav(comingStart)} />
  );
  return (
    <>
      {/* A phone's header is the panel's: the title with what runs. A desktop has the title in the content. */}
      {phone && <SidePanel title="Home" />}
      <div className="relative min-h-0 flex-1 overflow-y-auto dock-clear">
        {/* Left aligned beside the sidebar like every screen's content, 24/32 padding, and no wider than its three columns need. */}
        <div className="max-w-[1120px] p-4 sm:px-8 sm:py-6">
          {!phone && (
            <h1 className="mb-6 text-xl font-semibold tracking-tight">Home</h1>
          )}
          {/* Happening now and the three lists; the cards drop from three columns to two to one as the column narrows. */}
          <div className="@container flex flex-col gap-6 max-sm:gap-4">
            <HappeningNow
              model={happening}
              onOpen={onOpen}
              onOpenTitle={onOpenTitle}
              onOpenAdoption={onOpenAdoption}
              nav={nav(0)}
            />
            <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @4xl:grid-cols-3">
              <RecentlyAdded
                onOpenTitle={onOpenTitle}
                nav={nav(happeningEnd)}
                phone={phone}
              />
              {phone && comingCard}
              <RecentRequests
                onOpenTitle={onOpenTitle}
                nav={nav(requestsStart)}
              />
              {!phone && comingCard}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
