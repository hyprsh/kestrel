import { TitleBack } from "../layout/TitleHeader";
import { parseQuery } from "../filter/query";
import { KeyboardInput } from "../components/KeyboardInput";
import { EmptyState } from "../components/EmptyState";
import { Note } from "../components/Note";
import { Plus } from "lucide-react";
import { useAlbums, useMusicOn } from "../api/music";
import { useChannels } from "../api/youtube";
import { AlbumGrid } from "../music/AlbumGrid";
import { AlbumPage } from "../music/AlbumPage";
import { Music } from "../music/Music";
import { ChannelGrid } from "../youtube/ChannelGrid";
import { ChannelPage } from "../youtube/ChannelPage";
import { YouTube } from "../youtube/YouTube";
import {
  lazy,
  Suspense,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useProfiles, useTitles, type TitleRow } from "../api/queries";
import { useQueue } from "../api/queue";
import { useOpenCleanup } from "../cleanup/launch";
import { filterChips } from "../filter/chips";
import { FilterBar } from "../filter/FilterBar";
import { useKey, useListNav } from "../keys";
import { FacetFilterButton, SortButton } from "../layout/FilterButton";
import { PageHeader } from "../layout/PageHeader";
import { FilterChips, SidePanel } from "../layout/SidePanel";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { ManualSearchAt } from "../place";
import { usePhone } from "../responsive";
import { useSelection } from "../selection";
import { useNow } from "../time";
import { useDebounced } from "../loading";
import { size } from "./bits";
import { BulkActions } from "./BulkActions";
import { EpisodeViewContext } from "./episodeView";
import { episodeCode, seasonName } from "./episodes";
import {
  useEpisodeSearch,
  useEpisodeUpgrade,
  type EpisodeActions,
} from "./EpisodeActions";
import { EpisodeHitRows, hitDomId } from "./EpisodeHitRows";
import { useSlotNames, cellOf } from "./slots";
import {
  filterLibrary,
  libraryQualifiers,
  segmentOf,
  segments,
  segmentTerm,
  type Segment,
  withSegment,
  tabCounts,
  tabOf,
  withTab,
} from "./filter";
import { singleSlot } from "./rowChips";
import { AddTitle, LibraryMenu, StatusSection } from "./LibraryBar";
import { scopeCode } from "./scopeCode";
import { grabsByTitle } from "./rowState";
import {
  BackToLibrary,
  TitleDetail,
  TitlePending,
  type ManualSearchTarget,
} from "./TitleDetail";
import { gridLayout, TitleGrid } from "./TitleGrid";
import { TitleRows } from "./TitleRows";
import { useEpisodeResults, type EpisodeHit } from "./useEpisodeResults";
import { Button } from "../components/Button";
import { Skeleton } from "../components/Skeleton";

// Manual search is reached from a Title's page only, so its page is fetched when one opens.
const ManualSearchRoute = lazy(() =>
  import("./ManualSearchRoute").then((m) => ({ default: m.ManualSearchRoute })),
);

const noHits: EpisodeHit[] = [];

/**
 * The Library. Two screens: the list, and a Title's page (`titleOpen`, kept by the Shell in the address bar so Back
 * returns to the list). On a desktop the list is a grid of posters (./TitleGrid.tsx) under the tabs, the filter and the
 * Filter and Sort buttons; on a phone the SidePanel is its header, with the same tabs over a grid of three posters to a
 * row, which gives way to rows with tick boxes once Select Titles in the "…" menu asks for them.
 *
 * Everything is reachable from the keyboard: j/k and the arrows move, Enter opens the Title, Escape steps back, `/`
 * filters (with qualifiers such as is:wanted, see ./filter.ts, kept in the address bar), x ticks the Title under the
 * cursor. While Titles are ticked a bar floats over the foot of the list with what can be done to them together, and
 * Escape clears the ticks.
 */
export function Library({
  selectedId,
  onSelect,
  titleOpen,
  onOpenTitle,
  onCloseTitle,
  ownPage: ownPageAt,
  onOpenOwnPage,
  onCloseOwnPage,
  onAdd,
  onAdopt,
  query,
  onQuery,
  search,
  onSearch,
}: {
  selectedId: number | null;
  onSelect: (id: number) => void;
  /** Whether the Title page shows instead of the list, and how a click opens a Title and Back closes it. */
  titleOpen: boolean;
  onOpenTitle: (id: number) => void;
  onCloseTitle: () => void;
  /** The YouTube channel or album whose page shows instead of the list; null: none. */
  ownPage: { kind: "youtube" | "music"; id: number } | null;
  onOpenOwnPage: (page: { kind: "youtube" | "music"; id: number }) => void;
  onCloseOwnPage: () => void;
  onAdd: () => void;
  onAdopt: () => void;
  /** The filter field's text, kept by the Shell so it can live in the address bar. */
  query: string;
  onQuery: (query: string) => void;
  /** The Manual search the address names, and how to open one (pushing its address) or close it (Back); null closes. */
  search: ManualSearchAt | null;
  onSearch: (search: ManualSearchAt | null) => void;
}) {
  const phone = usePhone();
  const titles = useTitles();
  const queue = useQueue().data;
  const now = useNow();
  const openCleanup = useOpenCleanup();
  const profiles = useProfiles().data;
  const listRef = useRef<HTMLDivElement>(null);
  // How many posters a row of the desktop's grid holds, which the grid keeps up to date.
  const layout = useRef(gridLayout());
  const paneRef = useRef<HTMLElement>(null);

  const all = useMemo(() => titles.data ?? [], [titles.data]);
  const slots = useSlotNames();
  const musicOn = useMusicOn();
  // An album's address shows the list while Music is off.
  const ownPage = ownPageAt?.kind === "music" && !musicOn ? null : ownPageAt;
  const qualifiers = useMemo(
    () =>
      libraryQualifiers(
        (profiles ?? []).map((p) => ({
          name: p.name,
          description: slots.name(p.resolution),
        })),
        musicOn,
      ),
    [profiles, slots, musicOn],
  );
  // From the query itself, not the deferred copy, so a tapped segment is marked at once.
  const segment = segmentOf(parseQuery(query, qualifiers));
  // These two have a list of their own.
  const youtube = segment === "youtube";
  const music = segment === "music";
  const tabs = segments.filter((s) => s.value !== "music" || musicOn);
  const grabs = useMemo(() => grabsByTitle(queue), [queue]);
  const grabbing = useMemo(() => new Set(grabs.keys()), [grabs]);
  // The field shows what is typed at once; the list follows from a deferred copy, so a keystroke is not held up by
  // filtering and drawing thousands of Titles (React drops the stale pass when the next key comes).
  const shownQuery = useDeferredValue(query);
  const parsed = useMemo(
    () => parseQuery(shownQuery, qualifiers),
    [shownQuery, qualifiers],
  );
  const rows = useMemo(
    () => filterLibrary(all, parsed, profiles ?? [], grabbing),
    [all, parsed, profiles, grabbing],
  );
  const counts = useMemo(
    () =>
      titles.isSuccess
        ? tabCounts(all, parsed, profiles ?? [], grabbing)
        : null,
    [titles.isSuccess, all, parsed, profiles, grabbing],
  );
  const ids = useMemo(() => rows.map((r) => r.id), [rows]);
  const selection = useSelection(ids);
  const index = Math.max(
    0,
    rows.findIndex((r) => r.id === selectedId),
  ); // the first row until something is picked
  // A Title's page shows the Title the address names, in the filter or not; the list shows the cursor's.
  const current = titleOpen
    ? all.find((r) => r.id === selectedId)
    : (rows[index] as TitleRow | undefined);
  // The Episode and Season results above the Titles (a filter such as "harbour s2e5"): the cursor moves
  // through them and then the Titles. `hitKey` is the result it is on, null while it is on a Title.
  // Episode results fetch Series, so they wait for a pause in the typing.
  const hitsText = useDebounced(parsed.text, 300);
  const found = useEpisodeResults(rows, hitsText, true);
  const hits = hitsText === parsed.text ? found : noHits; // not the results of what was typed a moment ago
  const [hitKey, setHitKey] = useState<string | null>(null);
  const hitAt = hitKey === null ? -1 : hits.findIndex((h) => h.key === hitKey);
  const hit = hitAt >= 0 ? hits[hitAt] : null;
  const cursor = hit ? hitAt : hits.length + index;
  const episodeView = useContext(EpisodeViewContext);
  const episodeSearch = useEpisodeSearch();
  const episodeUpgrade = useEpisodeUpgrade();
  const showHit = (h: EpisodeHit) => {
    setHitKey(h.key);
    onSelect(h.title.id);
    episodeView?.setView({
      titleId: h.title.id,
      season: h.season,
      episode: h.episode?.number ?? null,
    });
  };
  const moveTo = (i: number) => {
    if (i < hits.length) showHit(hits[i]);
    else {
      setHitKey(null);
      onSelect(rows[i - hits.length].id);
    }
  };
  // The desktop's grid moves by poster sideways and by row up and down; the results above it are a list.
  const arrow = (at: number, key: string): number | null => {
    if (phone) return null;
    const count = hits.length + rows.length;
    const title = at - hits.length;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      if (title < 0) return null;
      const to = title + (key === "ArrowLeft" ? -1 : 1);
      return hits.length + Math.min(Math.max(to, 0), rows.length - 1);
    }
    const cols = layout.current.columns;
    if (key === "ArrowDown") {
      if (title < 0) return Math.min(at + 1, count - 1);
      // The last row may be short: from the one above, go to its end.
      if (title + cols < rows.length) return at + cols;
      return Math.floor(title / cols) < Math.floor((rows.length - 1) / cols)
        ? count - 1
        : at;
    }
    if (key !== "ArrowUp") return null;
    if (title < 0) return Math.max(at - 1, 0);
    if (title >= cols) return at - cols;
    return hits.length > 0 ? hits.length - 1 : at;
  };
  // A new first result (a new filter, or its episodes arriving) takes the cursor.
  const firstHit = hits[0]?.key ?? null;
  useEffect(() => {
    setHitKey(firstHit);
    if (hits[0] && !titleOpen) onSelect(hits[0].title.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstHit]);
  // A manual search replaces the Title pane; it has its own address (the Shell keeps it), and picking another Title in the list closes it.
  const searching = search !== null && search.titleId === current?.id;
  // The listbox (EntityList takes no ref), inside the scroller that holds the ref.
  // Without preventScroll the browser scrolls the whole list into view, past whatever leads it.
  const focusList = () =>
    listRef.current
      ?.querySelector<HTMLElement>("[role=listbox]")
      ?.focus({ preventScroll: true });
  // Keys work at once on either desktop screen, and going back lands on the list again.
  useEffect(() => {
    if (!titleOpen) focusList();
  }, [phone ? null : titleOpen]);
  // The page takes focus once its Title is there: a deep link waits for the list, a jump draws another page.
  const pageId = !phone && titleOpen && !searching ? current?.id : undefined;
  useEffect(() => {
    if (pageId !== undefined) paneRef.current?.focus();
  }, [pageId]);
  // The open Title was removed: its page has nothing to show.
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (!titleOpen) shown.current = null;
    else if (current) shown.current = current.id;
    else if (titles.isSuccess && shown.current === selectedId) onCloseTitle();
  }, [titleOpen, current?.id, selectedId, titles.isSuccess]);
  // Where the list was scrolled to, for the way back from a Title's page.
  const listScroll = useRef(0);
  const keys = !searching && !titleOpen && !youtube && !music && !ownPage;
  useListNav(
    "lib",
    hits.length + rows.length,
    cursor,
    moveTo,
    () => {
      if (hit) {
        showHit(hit);
        onOpenTitle(hit.title.id);
      } else if (current) onOpenTitle(current.id);
    },
    keys,
    arrow,
  );
  useKey("x", () => current && !hit && selection.toggle(current.id), keys);
  // `s` and `m` on a result: Search now, and Manual search (in the Slot that is Wanted, else the first).
  useKey(
    "s",
    () =>
      hit &&
      actionsOf(hit).search(
        hit.episodes,
        hit.episode ? episodeCode(hit.episode!) : seasonName(hit.season),
        hit.episode
          ? (ids) => ({ season: hit.season, episode_ids: ids })
          : () => ({ season: hit.season }),
      ),
    keys && hit !== null,
  );
  useKey(
    "m",
    () => {
      if (!hit) return;
      const v =
        hit.versions.find((x) =>
          hit.episodes.some((e) => cellOf(e, x.slot)?.state === "wanted"),
        ) ?? hit.versions[0];
      if (v)
        actionsOf(hit).manual(
          v,
          hit.episode
            ? { season: hit.season, episode_ids: [hit.episode.id] }
            : { season: hit.season },
          hit.episode ? episodeCode(hit.episode!) : seasonName(hit.season),
        );
    },
    keys && hit !== null,
  );

  // Under All the channels and albums follow the Titles; a filter is about Titles, so it hides them.
  const channels = useChannels().data ?? [];
  const allAlbums = useAlbums().data;
  const albums = (musicOn && allAlbums) || [];
  const openChannel = (id: number) => onOpenOwnPage({ kind: "youtube", id });
  const openAlbum = (id: number) => onOpenOwnPage({ kind: "music", id });
  const strip = (heading: string, grid: ReactNode) => (
    <section className={phone ? "px-4 pb-4" : "px-4 pb-4 pt-2"}>
      <h2 className="pb-2 text-sm font-medium text-muted-foreground">
        {heading}
      </h2>
      {grid}
    </section>
  );
  const others =
    query.trim() === "" && (channels.length > 0 || albums.length > 0) ? (
      <>
        {channels.length > 0 &&
          strip(
            "YouTube",
            <ChannelGrid channels={channels} onOpen={openChannel} />,
          )}
        {albums.length > 0 &&
          strip("Music", <AlbumGrid albums={albums} onOpen={openAlbum} />)}
      </>
    ) : null;

  const empty =
    titles.isSuccess &&
    all.length === 0 &&
    channels.length === 0 &&
    albums.length === 0;
  const total = rows.reduce((n, r) => n + r.size, 0);
  const counted = titles.isPending
    ? null
    : [`${rows.length} of ${all.length}`, total > 0 ? size(total) : null];

  // The term a phone's segment put there, which its field leaves out. Only a tap (or the address it opened at) sets it:
  // a term typed into the field stays in the field.
  const [tapped, setTapped] = useState(() => segmentTerm(segment));
  const hidden =
    phone &&
    tapped !== "" &&
    (query === tapped || query.startsWith(`${tapped} `))
      ? tapped
      : "";
  // Another list is read from its top.
  const toTop = () => {
    listScroll.current = 0;
    if (listRef.current) listRef.current.scrollTop = 0;
  };
  const field = (
    <FilterBar
      id="library-filter"
      shortcut="/"
      label="Filter the Library"
      placeholder={
        phone ? "Filter titles" : "Filter titles, e.g. resolution:uhd"
      }
      value={hidden ? query.slice(hidden.length + 1) : query}
      onChange={(text) =>
        onQuery(hidden ? [hidden, text].filter(Boolean).join(" ") : text)
      }
      qualifiers={qualifiers}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          // From the field the arrows go one Title at a time: left and right are the caret's.
          const next = Math.min(
            Math.max(cursor + (e.key === "ArrowDown" ? 1 : -1), 0),
            hits.length + rows.length - 1,
          );
          if (hits.length + rows.length > 0) moveTo(next);
        } else if (e.key === "Escape") {
          e.preventDefault();
          onQuery(hidden);
          focusList();
        } else if (e.key === "Enter") {
          e.preventDefault();
          focusList();
        }
      }}
    />
  );

  const status = (
    <StatusSection
      selected={tabOf(parsed)}
      counts={counts}
      onSelect={(tab) => onQuery(withTab(query, tab, qualifiers))}
    />
  );
  const menu = (
    <LibraryMenu
      onAdopt={onAdopt}
      onCleanup={() => openCleanup()}
      // The rows with tick boxes take the posters' place, at their top.
      onTick={
        phone
          ? () => {
              toTop();
              selection.setActive(true);
            }
          : undefined
      }
    />
  );
  const count = (
    <span className="text-xs shrink-0 text-muted-foreground tabular-nums">
      {counted ? (
        counted.filter(Boolean).join(" · ")
      ) : (
        <Skeleton width={48} height={14} />
      )}
    </span>
  );

  const bulk =
    selection.count > 0 ? (
      <BulkActions
        rows={rows.filter((r) => selection.has(r.id))}
        shown={rows.length}
        onSelectAll={selection.checkAll}
        onClear={selection.clear}
        compact={phone}
      />
    ) : null;

  const pick = (r: TitleRow) => {
    setHitKey(null);
    onSelect(r.id);
    onOpenTitle(r.id);
  };
  // A chip's popover (or the "+N" list) opens the Title at that Slot: its page scrolls to the Version and marks it, the address names it.
  const openSlot = (r: TitleRow, slot: string) => {
    setHitKey(null);
    onSelect(r.id);
    episodeView?.setView({ titleId: r.id, season: null, episode: null, slot });
    onOpenTitle(r.id);
  };
  const hitRows = (
    <EpisodeHitRows
      hits={hits}
      current={hit}
      actionsOf={actionsOf}
      phone={phone}
      onPick={(h) => {
        showHit(h);
        onOpenTitle(h.title.id);
      }}
    />
  );
  const nothing = titles.isPending ? (
    <TitlePending underBar={phone && titleOpen} />
  ) : (
    <div className="flex flex-1 items-center justify-center p-6 text-center">
      {titles.isError ? (
        <Note variant="error" size="small">
          Could not load the Library.
        </Note>
      ) : empty ? (
        <EmptyState
          title="Nothing here yet"
          description="Add your first Movie or Series."
        >
          <Button
            variant="primary"
            size="small"
            prefix={<Plus />}
            onClick={onAdd}
          >
            Add a Title
          </Button>
        </EmptyState>
      ) : titles.isSuccess ? (
        <EmptyState title="No Title matches." />
      ) : null}
    </div>
  );
  const listProps = {
    rows,
    index: hit ? -1 : index,
    loading: titles.isPending,
    grabs,
    now,
    selection,
    listRef,
    onPick: pick,
    // None without results: an empty list of them would still draw its border.
    lead: hits.length > 0 ? hitRows : undefined,
    navOffset: hits.length,
    activeId: hit ? hitDomId(hit) : undefined,
    onOpenSlot: openSlot,
    // An empty list says why.
    foot: (
      <>
        {others}
        {!phone &&
        rows.length === 0 &&
        hits.length === 0 &&
        !titles.isPending &&
        !others
          ? nothing
          : bulk}
      </>
    ),
    single: singleSlot(all),
    profileName: (key: string) =>
      profiles?.find((p) => p.key === key)?.name ?? key,
  };
  // Posters on both; ticking on a phone needs rows with boxes, so it takes the list's.
  const items = !phone ? (
    <TitleGrid {...listProps} scrollMemory={listScroll} layout={layout} />
  ) : selection.active ? (
    <TitleRows {...listProps} ticks phone scrollMemory={listScroll} />
  ) : (
    <TitleGrid {...listProps} phone scrollMemory={listScroll} layout={layout} />
  );
  const startSearchFor = (titleId: number, s: ManualSearchTarget) =>
    onSearch({ titleId, versionId: s.versionId, scope: s.scope?.code ?? null });
  const startSearch = (s: ManualSearchTarget) =>
    current && startSearchFor(current.id, s);
  /** What Search and Manual… do on a result row: for that Series, whichever Title the pane shows. */
  function actionsOf(
    h: EpisodeHit,
  ): Pick<EpisodeActions, "versions" | "search" | "upgrade" | "manual"> {
    return {
      versions: h.versions,
      search: (eps, label, scope) =>
        episodeSearch(h.versions, eps, label, scope),
      upgrade: episodeUpgrade,
      manual: (v, body, label) => {
        showHit(h);
        startSearchFor(h.title.id, {
          versionId: v.id,
          slot: v.slot,
          profileName: v.profileName,
          scope: { body, label, code: scopeCode(body, h.episodes) },
        });
      },
    };
  }
  // The selected Title's page, or the manual search that replaces it.
  const titlePage =
    current && searching ? (
      <Suspense fallback={<TitlePending />}>
        <ManualSearchRoute
          at={search}
          titleName={current.title}
          onBack={() => {
            onSearch(null);
            requestAnimationFrame(() => paneRef.current?.focus());
          }}
        />
      </Suspense>
    ) : current ? (
      <TitleDetail
        key={current.id}
        ref={paneRef}
        row={current}
        onEscape={onCloseTitle}
        onManualSearch={startSearch}
      />
    ) : titleOpen && titles.isSuccess ? (
      <div className="flex flex-1 items-center justify-center p-8 text-muted-foreground">
        This Title is not in the Library.
      </div>
    ) : (
      nothing
    );

  // An album's address shows nothing of Music while it is off.
  if (ownPage) {
    const Page = ownPage.kind === "music" ? AlbumPage : ChannelPage;
    const page = (
      <Page key={ownPage.id} id={ownPage.id} onClose={onCloseOwnPage} />
    );
    return phone ? (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <TitleBack onClick={onCloseOwnPage} />
        {page}
      </div>
    ) : (
      <div className="flex min-h-0 flex-1">{page}</div>
    );
  }

  // A phone shows one screen: a Title's page with a back button, or the list.
  if (phone && titleOpen)
    return (
      <div className="relative flex min-h-0 flex-1 flex-col">
        {/* The header bar with Back stays while the Title page scrolls; a manual search has its own. */}
        {!searching && (
          <TitleBack key={`back-${current?.id}`} onClick={onCloseTitle} />
        )}
        {titlePage}
      </div>
    );

  const hints = (
    <span className="text-xs flex items-center gap-1 text-muted-foreground pointer-coarse:hidden">
      <KeyboardInput small>j</KeyboardInput>
      <KeyboardInput small>k</KeyboardInput> move
    </span>
  );
  const filterControls = (
    <>
      <FacetFilterButton
        query={query}
        onQuery={onQuery}
        qualifiers={qualifiers}
        lead={status}
        leadActive={parsed.terms.some((t) => t.name === "is") ? 1 : 0}
      />
      <SortButton query={query} onQuery={onQuery} qualifiers={qualifiers} />
    </>
  );
  const chips = <FilterChips chips={filterChips(query, onQuery, qualifiers)} />;
  if (phone)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SidePanel
          title="Library"
          actions={
            <>
              {filterControls}
              {menu}
            </>
          }
          filter={field}
          chips={
            <>
              <Tabs
                value={segment}
                onValueChange={(v) => {
                  toTop();
                  setTapped(segmentTerm(v as Segment));
                  onQuery(withSegment(query, v as Segment, qualifiers));
                }}
              >
                {/* Six tabs only fit a phone when they sit closer, and the smallest phones scroll them. */}
                <TabsList
                  aria-label="Show"
                  className={
                    musicOn ? "w-full justify-start overflow-x-auto" : "w-full"
                  }
                >
                  {tabs.map((s) => (
                    <TabsTrigger
                      key={s.value}
                      value={s.value}
                      className={musicOn ? "px-1.5" : undefined}
                    >
                      {s.label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              {/* The segment says its own term, so it is not a chip too. */}
              <FilterChips
                chips={filterChips(query, onQuery, qualifiers, [
                  "sort",
                  ...(segment === "wanted" ? ["is"] : []),
                  ...(["movie", "series", "youtube", "music"].includes(segment)
                    ? ["kind"]
                    : []),
                ])}
              />
            </>
          }
        />
        <div className="relative flex min-h-0 flex-1 flex-col">
          {youtube ? (
            <YouTube
              search={parsed.text}
              onAdd={onAdd}
              onOpenChannel={openChannel}
            />
          ) : music ? (
            <Music search={parsed.text} onAdd={onAdd} onOpenAlbum={openAlbum} />
          ) : rows.length === 0 && !titles.isPending && !others ? (
            nothing
          ) : (
            items
          )}
        </div>
      </div>
    );

  if (titleOpen)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {/* The Title page has its own Back; until there is one (loading, failed, unknown), it is here. */}
        {!current && (
          <div className="px-8 pt-6">
            <BackToLibrary onClick={onCloseTitle} />
          </div>
        )}
        <div className="flex min-h-0 flex-1">{titlePage}</div>
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Library"
        actions={
          <>
            {menu}
            <AddTitle onAdd={onAdd} />
          </>
        }
      />
      <div className="flex shrink-0 flex-col gap-2.5 p-4">
        {/* The filter drops under the tabs where the two do not fit side by side. */}
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={segment}
            onValueChange={(v) => {
              toTop();
              onQuery(withSegment(query, v as Segment, qualifiers));
            }}
          >
            <TabsList aria-label="Show">
              {tabs.map((t) => (
                <TabsTrigger key={t.value} value={t.value}>
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <div className="w-80 min-w-0 shrink">{field}</div>
            {filterControls}
          </div>
        </div>
        {chips}
      </div>
      {youtube ? (
        <YouTube
          search={parsed.text}
          onAdd={onAdd}
          onOpenChannel={openChannel}
        />
      ) : music ? (
        <Music search={parsed.text} onAdd={onAdd} onOpenAlbum={openAlbum} />
      ) : (
        items
      )}
      <footer className="flex shrink-0 items-center justify-between gap-3 px-4 py-2">
        {hints}
        {!youtube && !music && count}
      </footer>
    </div>
  );
}
