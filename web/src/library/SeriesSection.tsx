// chrome: domain-visual
import { Note } from "../components/Note";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueue } from "../api/queue";
import {
  ApiError,
  useEpisodes,
  type Episode,
  type Profile,
  type TitleDetail,
} from "../api/queries";
import { useDisplay } from "../display/useDisplay";
import { LoadingRegion } from "../loading";
import { useUrlParam } from "../place";
import { TickedBar, useEpisodeActions, wantedIn } from "./EpisodeActions";
import { Search } from "lucide-react";
import { EpisodeRows } from "./EpisodeRows";
import { useEpisodeView } from "./episodeView";
import {
  bySeason,
  isUnaired,
  matchesFilter,
  orderEpisodes,
  orderSeasons,
  type EpisodeFilter,
  seasonName,
} from "./episodes";
import { grabsByEpisode } from "./cellDetail";
import { SeasonPicker } from "./SeasonPicker";
import { SeasonHead } from "./SeasonHead";
import { useNow } from "../time";
import { VersionTable } from "./VersionTable";
import { slotsOf } from "./slots";
import type { ManualSearchTarget } from "./TitleDetail";
import { Skeleton } from "../components/Skeleton";
import { Menu, MenuButton, MenuContainer, MenuItem } from "../components/Menu";

const noEpisodes: Episode[] = [];

/** The filter's value in the address ("?show=wanted"); All leaves the address clean. */
const paramOfFilter: Record<EpisodeFilter, string> = {
  all: "",
  missing: "wanted",
  downloading: "downloading",
  unaired: "not-aired",
};
const filterOfParam = (v: string | null): EpisodeFilter =>
  (["missing", "downloading", "unaired"] as const).find(
    (f) => paramOfFilter[f] === v,
  ) ?? "all";

/**
 * What a Series adds to its Title page, below its header: one season's episodes (SeasonHead.tsx, EpisodeRows.tsx), picked with a
 * button per season (SeasonPicker.tsx), then the Versions as cards (VersionTable.tsx). While episodes are ticked, their floating bar
 * shows. One filter (All, Wanted, Downloading, Not aired, with whole-Series counts) offers only the seasons with a matching episode
 * and shows only matching episodes. The season shown lives in the address bar ("?open=5", or the old "?season=2"), as does the found
 * episode (episodeView.ts) and the filter ("?show=wanted"). The Versions come from the Title, at most four.
 */
export function SeriesSection({
  title,
  profiles,
  profileName,
  onManualSearch,
}: {
  title: TitleDetail;
  profiles: Profile[];
  profileName: (key: string) => string;
  onManualSearch?: (t: ManualSearchTarget) => void;
}) {
  const slotList = useMemo(() => slotsOf(title), [title]);
  const slots = useMemo(() => slotList.map((s) => s.key), [slotList]);
  const { display, ready } = useDisplay();
  const query = useEpisodes(title.id);
  const loaded = query.data;
  const episodes = useMemo(
    () => (loaded ? orderEpisodes(loaded, display.season_order) : noEpisodes),
    [loaded, display.season_order],
  );
  const grouped = useMemo(() => bySeason(episodes), [episodes]);
  const seasons = useMemo(
    () => orderSeasons([...grouped.keys()], display.season_order),
    [grouped, display.season_order],
  );
  const view = useEpisodeView(title.id);
  const now = useNow();
  const queue = useQueue();
  const grabs = useMemo(
    () => grabsByEpisode(queue.data, title.id),
    [queue.data, title.id],
  );

  // The filter over the episodes (kept in the address, "?show=wanted") and the fold of the episodes not aired yet in each season.
  const [shownParam, setShownParam] = useUrlParam("show");
  const filter = filterOfParam(shownParam);
  const setFilter = useCallback(
    (f: EpisodeFilter) => setShownParam(f === "all" ? null : paramOfFilter[f]),
    [setShownParam],
  );
  // Another Title starts unfiltered; the address of the first one keeps what it names.
  const lastTitle = useRef(title.id);
  useEffect(() => {
    if (lastTitle.current === title.id) return;
    lastTitle.current = title.id;
    setShownParam(null);
  }, [title.id, setShownParam]);
  const [folded, setFolded] = useState<Record<number, boolean>>({});
  const shownOf = useMemo(() => {
    return (n: number) => {
      const inSeason = grouped.get(n) ?? noEpisodes;
      const filtered = inSeason.filter((e) => matchesFilter(e, slots, filter));
      const unaired =
        filter === "all"
          ? filtered.filter((e) => isUnaired(e, slots))
          : noEpisodes;
      // One episode not out yet is no bother, and a season with nothing aired shows its episodes: a lone fold row would hide the whole table.
      const folds = unaired.length > 1 && unaired.length < filtered.length;
      const foundHere =
        view.season === n &&
        view.episode !== null &&
        unaired.some((e) => e.number === view.episode);
      const expanded = !!folded[n] || foundHere;
      return {
        inSeason,
        filtered,
        unaired,
        folds,
        expanded,
        shown:
          folds && !expanded
            ? filtered.filter((e) => !unaired.includes(e))
            : filtered,
      };
    };
  }, [grouped, filter, folded, slots, view.season, view.episode]);
  // With a filter picked only the seasons holding a match are offered.
  const listed = useMemo(
    () =>
      filter === "all"
        ? seasons
        : seasons.filter((n) =>
            (grouped.get(n) ?? noEpisodes).some((e) =>
              matchesFilter(e, slots, filter),
            ),
          ),
    [seasons, grouped, slots, filter],
  );
  // One season shows at a time: the found episode's, else the one the address names, else the newest numbered season with something
  // aired.
  const picked = useMemo(() => {
    const named = [
      view.episode !== null ? view.season : null,
      view.open?.[0],
      view.season,
    ];
    const numbered = listed.filter((n) => n > 0).sort((a, b) => b - a);
    const aired = numbered.find((n) =>
      (grouped.get(n) ?? noEpisodes).some((e) => !isUnaired(e, slots)),
    );
    return (
      named.find((n) => n != null && listed.includes(n)) ??
      aired ??
      numbered[0] ??
      listed[0] ??
      null
    );
  }, [view.episode, view.season, view.open, listed, grouped, slots]);
  const shown = useMemo(
    () => (picked === null ? noEpisodes : shownOf(picked).shown),
    [picked, shownOf],
  );
  const actions = useEpisodeActions(
    title,
    episodes,
    shown,
    slots,
    onManualSearch,
  );

  // A season's "Select All" ticks what is shown of it.
  const selectSeason = () => actions.selection.checkIds(shown.map((e) => e.id));

  // The episode an address names ("?season=&episode="), highlighted in its season.
  const inFoundSeason =
    view.season !== null
      ? (grouped.get(view.season) ?? noEpisodes)
      : noEpisodes;
  const found =
    view.episode === null
      ? null
      : (inFoundSeason.find((e) => e.number === view.episode)?.id ?? null);

  const manual = onManualSearch ?? (() => {});
  // Whether there is a table of episodes to work with; until then the head shows its Versions over a note, a skeleton or the error.
  const ok = !query.isError && !!loaded && ready && episodes.length > 0;

  const count = (f: EpisodeFilter) =>
    episodes.filter((e) => matchesFilter(e, slots, f)).length;
  const filterTabs: { value: EpisodeFilter; title: string }[] = [
    { value: "all", title: `All ${count("all")}` },
    { value: "missing", title: `Wanted ${count("missing")}` },
    { value: "downloading", title: `Downloading ${count("downloading")}` },
    { value: "unaired", title: `Not aired ${count("unaired")}` },
  ];
  const body = (n: number) => {
    const { unaired, folds, expanded, shown: rows } = shownOf(n);
    return rows.length === 0 && !folds ? (
      <p className="text-[13px]/4.5 border-t border-border px-3.5 py-3 text-muted-foreground">
        No episodes match.
      </p>
    ) : (
      <EpisodeRows
        season={n}
        episodes={rows}
        slots={slotList}
        actions={actions}
        found={found}
        grabs={grabs}
        fold={
          folds
            ? {
                episodes: unaired,
                expanded,
                onToggle: () => setFolded((f) => ({ ...f, [n]: !expanded })),
                atStart: display.season_order === "newest_first",
              }
            : undefined
        }
      />
    );
  };
  let rows: ReactNode;
  if (query.isError) {
    rows = (
      <div className="px-3.5 py-3">
        <Note variant="error" size="small">
          {query.error instanceof ApiError
            ? query.error.message
            : "Could not load the episodes."}
        </Note>
      </div>
    );
  } else if (!loaded || !ready) rows = <EpisodesSkeleton />;
  else if (episodes.length === 0)
    rows = (
      <p className="text-[13px]/4.5 px-3.5 py-3 text-muted-foreground">
        TheTVDB lists no episodes yet.
      </p>
    );
  else if (listed.length === 0)
    rows = (
      <p className="text-[13px]/4.5 border-t border-border px-3.5 py-3 text-muted-foreground">
        No episodes match.
      </p>
    );
  else
    rows = (
      <SeasonHead
        key={picked}
        season={picked!}
        episodes={grouped.get(picked!) ?? noEpisodes}
        latest={picked === Math.max(0, ...grouped.keys())}
        slots={slotList}
        actions={actions}
        onSelectAll={selectSeason}
        now={now}
        menuExtra={
          <>
            {/* One Version's own search: the season's menu searches them all. */}
            {actions.versions.length > 1 &&
              actions.versions
                .filter((v) =>
                  wantedIn(grouped.get(picked!) ?? noEpisodes, [v]),
                )
                .map((v) => (
                  <MenuItem
                    key={v.slot}
                    prefix={<Search aria-hidden className="size-4" />}
                    onSelect={() =>
                      actions.search(
                        grouped.get(picked!) ?? noEpisodes,
                        seasonName(picked!),
                        () => ({ season: picked! }),
                        v.slot,
                      )
                    }
                  >
                    {`Search ${seasonName(picked!)} for ${v.slotName}`}
                  </MenuItem>
                ))}
          </>
        }
      >
        {body(picked!)}
      </SeasonHead>
    );
  return (
    <div className="mt-6 flex flex-col gap-6">
      <div className="flex flex-col gap-6">
        <VersionTable
          title={title}
          slots={slotList}
          profiles={profiles}
          profileName={profileName}
          onManualSearch={manual}
          episodeCount={episodes.length}
          marked={view.slot}
          filter={
            ok && (
              <>
                {picked !== null && listed.length > 1 && (
                  <SeasonPicker
                    seasons={listed}
                    picked={picked}
                    onPick={view.only}
                  />
                )}
                <MenuContainer position="bottom-start">
                  <MenuButton
                    variant="secondary"
                    size="small"
                    showChevron
                    aria-label="Show episodes"
                  >
                    {filterTabs.find((t) => t.value === filter)?.title}
                  </MenuButton>
                  <Menu aria-label="Show episodes">
                    {filterTabs.map((t) => (
                      <MenuItem
                        key={t.value}
                        role="radio"
                        checked={t.value === filter}
                        onSelect={() => setFilter(t.value)}
                      >
                        {t.title}
                      </MenuItem>
                    ))}
                  </Menu>
                </MenuContainer>
              </>
            )
          }
        >
          {rows}
        </VersionTable>
      </div>
      {ok && <TickedBar actions={actions} />}
    </div>
  );
}

/** The rows of the table while the episodes load, in the shape of the real ones. */
function EpisodesSkeleton() {
  return (
    <LoadingRegion label="Loading episodes">
      <div aria-hidden className="flex flex-col gap-3 p-3.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} width={`${70 + ((i * 13) % 30)}%`} height={24} />
        ))}
      </div>
    </LoadingRegion>
  );
}
