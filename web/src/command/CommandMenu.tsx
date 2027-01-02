import {
  CommandMenu as Palette,
  CommandMenuGroup,
  CommandMenuInput,
  CommandMenuList,
} from "../components/CommandMenu";
import { Note } from "../components/Note";
import { useToasts } from "../components/Toast";
import { useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Command,
  Disc3,
  Download,
  Eraser,
  FolderInput,
  HardDrive,
  LogOut,
  Plus,
  Search,
  SunMoon,
  Wand,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ApiError,
  lookupDetailQuery,
  useCreateTitle,
  useLookup,
  useTitles,
  type LookupResult,
  type TitleRow,
} from "../api/queries";
import {
  useAddAlbum,
  useAlbums,
  useAlbumSearch,
  foundCoverUrl,
  useMusicOn,
  type FoundAlbum,
} from "../api/music";
import { useAddDownload, useFollow } from "../api/youtube";
import { useRootFolders } from "../api/settings";
import { albumLink } from "@contract/album-link.ts";
import { useOpenPlace } from "../place";
import { rank } from "../fuzzy";
import { slotVersions, useSlotNames } from "../library/slots";
import { Poster, TitlePoster } from "../poster";
import { useAfter, useDebounced } from "../loading";
import { usePhone } from "../responsive";
import { shownState } from "../ui/slotState";
import { linkKind } from "../youtube/link";
import { AlbumCover } from "../music/AlbumCover";
import { AlbumFlow, albumLine } from "./AlbumFlow";
import { AddFlow, useChoiceLabel, type Added, type Choice } from "./AddFlow";
import {
  allEpisodes,
  createBody,
  monitorClause,
  pickedFrom,
  resultLine,
  versionsOf,
} from "./addModel";
import { Hints, Row } from "./Rows";
import {
  linkName,
  linkNote,
  YouTubeFlow,
  type PastedLink,
} from "./YouTubeFlow";
import { Button } from "../components/Button";

export type MenuMode = "root" | "add";

export type MenuAction = {
  id: string;
  label: string;
  keywords?: string;
  run: () => void;
};
export type MenuTarget = { id: string; label: string; icon?: ReactNode };

/** What a command does, under its name. */
const actionNotes: Record<string, string> = {
  "search-wanted": "Ask the indexers now",
  theme: "Light, dark or the system’s",
  setup: "Walk through the setup again",
  adopt: "Bring in files already on disk",
  cleanup: "Samples, subtitles and other leftovers",
  space: "Delete what nobody watches",
  logout: "End this session",
};

const actionIcons: Record<string, ReactNode> = {
  "search-wanted": <Search />,
  theme: <SunMoon />,
  setup: <Wand />,
  adopt: <FolderInput />,
  cleanup: <Eraser />,
  space: <HardDrive />,
  logout: <LogOut />,
};

type Entry = { id: string; label: string; keywords?: string; node: ReactNode };

/** A Library Title's state in a word or two: "6 Wanted · Downloading", "Have". */
function stateLine(t: TitleRow): string {
  const states = slotVersions(t).map((v) => shownState(v.state, t.monitored));
  const parts: string[] = [];
  if (t.kind === "series") {
    const wanted = t.wanted_episodes?.wanted ?? 0;
    if (wanted > 0) parts.push(`${wanted} Wanted`);
  } else if (states.includes("wanted")) parts.push("Wanted");
  if (states.includes("downloading")) parts.push("Downloading");
  if (parts.length === 0)
    parts.push(
      states.length > 0 && states.every((s) => s === "unmonitored")
        ? "Not Monitored"
        : states.includes("unreleased")
          ? "Not Out Yet"
          : states.includes("filled")
            ? "Have"
            : "Nothing Yet",
    );
  return [t.kind === "series" ? "Series" : "Movie", ...parts].join(" · ");
}

/**
 * The ⌘K menu: one stack of same-size rows. The empty menu lists Recent Titles, Actions and Go To; typing searches the Library, the
 * commands and TMDB together. A TMDB result is a page inside the menu (see AddFlow) whose choices each open their own list, and
 * Esc goes back one level, closing at the root. A result already in the Library opens that Title instead. A YouTube link is not
 * searched for: it is the one row, with a page of its own (see YouTubeFlow). While Music is on, albums from MusicBrainz follow as
 * the last group, which loads on its own because MusicBrainz is slow (see AlbumFlow). A link to an album shows that group alone.
 */
export function CommandMenu({
  initialMode,
  actions,
  places,
  onClose,
  onGo,
  onOpenTitle,
  onOpenActivity,
  onOpenAlbum,
}: {
  initialMode: MenuMode;
  actions: MenuAction[];
  places: MenuTarget[];
  onClose: () => void;
  onGo: (place: string) => void;
  onOpenTitle: (id: number) => void;
  /** Opens Activity, where a YouTube download shows. */
  onOpenActivity: () => void;
  onOpenAlbum: (id: number) => void;
}) {
  const phone = usePhone();
  const [mode, setMode] = useState<MenuMode>(initialMode);
  const [query, setQuery] = useState("");
  // The page of a TMDB result, an album or a YouTube link and the lists opened from it; null is the root. The root's query
  // waits in `saved`.
  const [flow, setFlow] = useState<
    | ({ trail: Choice[] } & (
        | { result: LookupResult; link?: undefined; album?: undefined }
        | { link: PastedLink; album?: undefined }
        | { album: FoundAlbum; link?: undefined }
      ))
    | null
  >(null);
  const [saved, setSaved] = useState("");
  const titles = useTitles();
  const slots = useSlotNames();
  const choiceLabel = useChoiceLabel();
  const create = useCreateTitle();
  const request = useAddDownload();
  const following = useFollow();
  const openPlace = useOpenPlace();
  /** The links asked for and not yet answered. */
  const requesting = useRef(new Set<string>());
  const toasts = useToasts();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<(() => void) | null>(null);

  // A row click takes focus off the input, and the input is gone while a page or list shows: back at the root it is refocused.
  useEffect(() => {
    if (!flow) inputRef.current?.focus();
  }, [flow, mode]);

  // A page's filter is not for TMDB: the root's query stays, so that its results are there at once on the way back.
  const debounced = useDebounced(flow ? saved : query, 250);
  const kind = flow ? null : linkKind(query);
  const link = kind && { url: query.trim(), kind };
  const music = useMusicOn();
  const roots = useRootFolders();
  const toAlbum = music && !flow ? albumLink(query) : null;
  // What an answer finds on screen: the link, and whether its page is open. Nothing once the menu has closed.
  const shown = useRef<{ url?: string; page?: boolean }>({});
  const shownUrl = (flow?.link ?? link)?.url;
  const onPage = flow !== null;
  useEffect(() => {
    shown.current = { url: shownUrl, page: onPage };
    return () => {
      shown.current = {};
    };
  }, [shownUrl, onPage]);
  // Right after a link is changed or cleared, `debounced` still holds it.
  const lookup = useLookup(
    flow ||
      link ||
      linkKind(debounced) ||
      // Until the settings say that Music is off, TMDB is not sent a link to an album.
      ((music || !roots.data) && albumLink(debounced))
      ? ""
      : debounced,
  );
  const addAlbum = useAddAlbum();
  const typed = (flow ? saved : query).trim();
  // MusicBrainz takes one request a second, so it waits for a longer pause than TMDB.
  const settled = useDebounced(typed, 700);
  const albumText =
    music &&
    settled === typed &&
    settled.length > 2 &&
    !linkKind(settled) &&
    albumLink(settled) !== "other"
      ? settled
      : "";
  const albums = useAlbumSearch(albumText);
  // The search can be from before an album was added or removed.
  const library = useAlbums().data;
  const inLibrary = (a: FoundAlbum) =>
    library ? (library.find((l) => l.mbid === a.mbid)?.id ?? null) : a.album_id;
  const searching =
    !flow &&
    !link &&
    !toAlbum &&
    query.trim() !== "" &&
    !lookup.isError &&
    (query !== debounced || lookup.isFetching);
  // A quick answer shows no loading line at all.
  const showLoading = useAfter(300, searching);

  const push = (c: Choice) => {
    setQuery("");
    setFlow((f) => f && { ...f, trail: [...f.trail, c] });
  };
  const pop = () => {
    if (!flow) return;
    if (flow.trail.length === 0) {
      setFlow(null);
      setQuery(saved);
    } else {
      setQuery("");
      setFlow({ ...flow, trail: flow.trail.slice(0, -1) });
    }
  };
  const startFlow = (
    page:
      { result: LookupResult } | { link: PastedLink } | { album: FoundAlbum },
  ) => {
    setSaved(query);
    setQuery("");
    setFlow({ ...page, trail: [] });
  };

  // After adding the menu closes and a Toast confirms, with a link to the Title.
  const added = (a: Added) => {
    toasts.success({
      text: (
        <span className="flex flex-col">
          <span className="font-medium">Added {a.title}</span>
          {a.summary && <span className="opacity-80">{a.summary}</span>}
        </span>
      ),
      action: { label: "Open", onClick: () => onOpenTitle(a.id) },
    });
    onClose();
  };

  // ⌘↵ on a result adds it as Kestrel would by default, without opening its page.
  const quickAdd = async (r: LookupResult) => {
    try {
      const detail = await qc.fetchQuery(lookupDetailQuery(r.kind, r.tmdb_id));
      const versions = versionsOf(pickedFrom(detail));
      if (versions.length === 0) {
        toasts.error(
          `Couldn’t add ${r.title}. No Version default is set; open it to choose a Profile.`,
        );
        return;
      }
      const title = await create.mutateAsync(
        createBody(r, pickedFrom(detail), allEpisodes, null, null),
      );
      added({
        id: title.id,
        title: r.title,
        summary: [
          versions.map((v) => slots.name(v.slot)).join(" and "),
          r.kind === "series" ? monitorClause(allEpisodes, null) : "",
        ]
          .filter(Boolean)
          .join(" · "),
      });
    } catch (e) {
      toasts.error(
        `Couldn’t add ${r.title}. ${e instanceof ApiError ? e.message : "Try again."}`,
      );
    }
  };

  // Adds an album once, however often it is pressed. It takes some seconds, in which the menu may be closed or used for
  // something else, and then it is left alone.
  const addingAlbums = useRef(new Set<string>());
  const view = JSON.stringify([typed, flow?.album?.mbid]);
  const shownView = useRef<string | null>(view);
  useEffect(() => {
    shownView.current = view;
    return () => {
      shownView.current = null;
    };
  }, [view]);
  const addFound = async (a: FoundAlbum) => {
    if (addingAlbums.current.has(a.mbid)) return;
    addingAlbums.current.add(a.mbid);
    try {
      const album = await addAlbum.mutateAsync(a.mbid);
      toasts.success({
        text: (
          <span className="flex flex-col">
            <span className="font-medium">Added {album.title}</span>
            <span className="opacity-80">{album.artist}</span>
          </span>
        ),
        action: { label: "Open", onClick: () => onOpenAlbum(album.id) },
      });
      if (shownView.current === view) onClose();
    } catch (e) {
      toasts.error(
        `Couldn’t add ${a.title}. ${e instanceof ApiError ? e.message : "Try again."}`,
      );
    } finally {
      addingAlbums.current.delete(a.mbid);
    }
  };

  // Asks for a link's videos once, however often it is pressed.
  const download = async (
    { url, kind }: PastedLink,
    choices: { show?: string; root_folder?: string } = {},
  ) => {
    if (requesting.current.has(url)) return;
    requesting.current.add(url);
    try {
      await request.mutateAsync({ url, ...choices });
    } finally {
      requesting.current.delete(url);
    }
    toasts.success({
      text: (
        <span className="flex flex-col">
          <span className="font-medium">{linkName[kind]} queued</span>
          {choices.show && <span className="opacity-80">{choices.show}</span>}
        </span>
      ),
      action: { label: "Open", onClick: onOpenActivity },
    });
    // The menu may have moved on to something else, or be another one, before the answer.
    if (shown.current.url === url) onClose();
  };
  // Follows a link once; asking YouTube what it names takes some seconds.
  const follow = async (
    { url }: PastedLink,
    choices: { show?: string; root_folder?: string; existing: boolean },
  ) => {
    const key = `follow ${url}`;
    if (requesting.current.has(key)) return;
    requesting.current.add(key);
    try {
      const f = await following.mutateAsync({ url, ...choices });
      toasts.success({
        text: `Following ${f.title}`,
        action: {
          label: "Open",
          onClick: () => openPlace(`/library/youtube/${f.channel_id}`),
        },
      });
      if (shown.current.url === url) onClose();
    } catch (e) {
      // The page shows it while it is open.
      if (!shown.current.page || shown.current.url !== url)
        toasts.error(
          `Couldn’t follow it. ${e instanceof ApiError ? e.message : "Try again."}`,
        );
    } finally {
      requesting.current.delete(key);
    }
  };
  const downloadFailed = (e: unknown) =>
    toasts.error(
      `Couldn’t download it. ${e instanceof ApiError ? e.message : "Try again."}`,
    );

  const results = link || toAlbum ? undefined : lookup.data?.items;
  const resultRow = (r: LookupResult) => {
    const inLibrary = r.in_library !== null;
    return (
      <Row
        key={`${r.kind}-${r.tmdb_id}`}
        id={`tmdb-${r.kind}-${r.tmdb_id}`}
        poster={<Poster src={r.poster} size="row" />}
        title={r.title}
        year={r.year}
        sub={resultLine(r)}
        trail={
          inLibrary
            ? "In Library"
            : !r.addable
              ? r.not_addable_reason === "tvdb_unavailable"
                ? "TheTVDB Unreachable"
                : "Not Found on TheTVDB"
              : undefined
        }
        // One Kestrel cannot find on TheTVDB opens, to take its id by hand.
        disabled={
          !r.addable && !inLibrary && r.not_addable_reason !== "not_on_tvdb"
        }
        closes={inLibrary}
        run={() =>
          inLibrary ? onOpenTitle(r.in_library!) : startFlow({ result: r })
        }
      />
    );
  };

  const q = query.trim();
  const rootRows = useMemo(() => {
    if (flow)
      return {
        groups: [] as { heading: string; rows: ReactNode[] }[],
        count: 0,
      };
    const addAction: Entry = {
      id: "action-add",
      label: "Add Title…",
      keywords: `movie series new search add title tmdb${music ? " music album" : ""}`,
      node: (
        <Row
          key="action-add"
          icon={<Plus />}
          title="Add Title…"
          sub={
            music
              ? "Search for a Movie, Series or album"
              : "Search TMDB for a Movie or Series"
          }
          run={() => {
            setQuery("");
            setMode("add");
          }}
        />
      ),
    };
    const act: Entry[] = [
      addAction,
      ...actions.map((a) => ({
        id: `action-${a.id}`,
        label: a.label,
        keywords: a.keywords,
        node: (
          <Row
            key={`action-${a.id}`}
            icon={actionIcons[a.id] ?? <Command />}
            title={a.label}
            sub={actionNotes[a.id]}
            closes
            run={a.run}
          />
        ),
      })),
    ];
    const go: Entry[] = places.map((p) => ({
      id: `go-${p.id}`,
      label: p.label,
      node: (
        <Row
          key={`go-${p.id}`}
          icon={p.icon ?? <Ban />}
          title={p.label}
          sub={
            p.id === "library" && titles.data
              ? `${titles.data.length.toLocaleString("en")} Titles`
              : undefined
          }
          closes
          run={() => onGo(p.id)}
        />
      ),
    }));
    const titleRow = (t: TitleRow, recent = false) => (
      <Row
        key={`${recent ? "recent" : "title"}-${t.id}`}
        poster={<TitlePoster id={t.id} hasPoster={t.has_poster} size="row" />}
        title={t.title}
        year={t.year}
        sub={stateLine(t)}
        closes
        run={() => onOpenTitle(t.id)}
      />
    );
    if (q === "") {
      const recent = (titles.data ?? []).slice(0, 3);
      return {
        groups: [
          ...(recent.length > 0
            ? [
                {
                  heading: "Recent",
                  rows: recent.map((t) => titleRow(t, true)),
                },
              ]
            : []),
          { heading: "Actions", rows: act.map((e) => e.node) },
          { heading: "Go To", rows: go.map((e) => e.node) },
        ],
        count: recent.length + act.length + go.length,
      };
    }
    const scored = <T,>(
      hits: { item: T; match: { score: number } }[],
      toRow: (t: T) => ReactNode,
      heading: string,
    ) => ({
      score: hits[0]?.match.score ?? -1,
      heading,
      rows: hits.map((h) => toRow(h.item)),
    });
    const groups = [
      scored(
        rank(q, titles.data ?? [], (t) => [t.title, t.primary_title]).slice(
          0,
          6,
        ),
        (t) => titleRow(t),
        "Titles",
      ),
      scored(
        rank(q, go, (i) => [i.label]),
        (i) => i.node,
        "Go To",
      ),
      scored(
        rank(q, act, (i) => [i.label, i.keywords ?? ""]),
        (i) => i.node,
        "Actions",
      ),
    ]
      .filter((g) => g.rows.length > 0)
      .sort((a, b) => b.score - a.score); // the group holding the best match first; ties keep this order
    return { groups, count: groups.reduce((n, g) => n + g.rows.length, 0) };
  }, [flow, q, actions, places, titles.data, onGo, onOpenTitle, music]);

  // TMDB's results follow the Library and the commands, as one more group.
  const meant = results && lookup.data?.did_you_mean;
  const found: ReactNode[] =
    mode === "add" || q !== ""
      ? [
          ...(meant
            ? [
                <Row
                  key="did-you-mean"
                  icon={<Search />}
                  title={`Did you mean ${meant}?`}
                  run={() => {
                    setQuery(meant);
                  }}
                />,
              ]
            : []),
          ...(results ?? []).map(resultRow),
        ]
      : [];
  // Albums come last and late: their group only ever grows at the foot, so no row above it moves.
  const albumRows: ReactNode[] = [];
  const findsAlbums = music && !flow && !link && typed.length > 2;
  const searchingAlbums =
    findsAlbums && (settled !== typed || albums.isPending);
  const noAlbumRow = (key: string, title: string, sub: string) => (
    <Row
      key={key}
      icon={<Disc3 />}
      title={title}
      sub={sub}
      disabled
      run={() => {}}
    />
  );
  if (toAlbum === "other")
    albumRows.push(
      noAlbumRow(
        "albums-other",
        "Only links to albums work",
        "Not to a song, an artist or a playlist, and no short links",
      ),
    );
  else if (findsAlbums) {
    if (settled === typed && albums.isError)
      albumRows.push(
        noAlbumRow(
          "albums-failed",
          "No albums for now",
          albums.error instanceof ApiError
            ? albums.error.message
            : "MusicBrainz could not be searched",
        ),
      );
    else if (searchingAlbums)
      albumRows.push(
        <Row
          key="albums-loading"
          icon={<Disc3 />}
          title="Searching MusicBrainz…"
          disabled
          run={() => {}}
        />,
      );
    else {
      if (albums.data?.link === "none")
        albumRows.push(
          noAlbumRow(
            "albums-none",
            "No album found for this link",
            "Type the artist and the album instead",
          ),
        );
      if (albums.data?.link === "named")
        albumRows.push(
          noAlbumRow(
            "albums-named",
            "MusicBrainz does not know this link",
            "These albums have a name like it",
          ),
        );
      for (const a of (albums.data?.albums ?? []).slice(0, 10)) {
        const held = inLibrary(a);
        albumRows.push(
          <Row
            key={a.mbid}
            id={`album-${a.mbid}`}
            poster={<AlbumCover src={foundCoverUrl(a.mbid)} size="square" />}
            title={a.title}
            year={a.year}
            sub={albumLine(a)}
            trail={held !== null ? "In Library" : undefined}
            closes={held !== null}
            run={() =>
              held !== null ? onOpenAlbum(held) : startFlow({ album: a })
            }
          />,
        );
      }
    }
  }
  const groups = mode === "add" || link || toAlbum ? [] : rootRows.groups;
  const rowCount = (mode === "add" ? 0 : rootRows.count) + found.length;

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter" && mod && !e.nativeEvent.isComposing) {
      if (flow) {
        // On the page ⌘↵ adds; in a list it picks like Enter.
        if (flow.trail.length === 0) {
          e.preventDefault();
          addRef.current?.();
        }
        return;
      }
      if (link) {
        e.preventDefault();
        void download(link).catch(downloadFailed);
        return;
      }
      const active = inputRef.current?.getAttribute("aria-activedescendant");
      const id =
        (active &&
          document
            .getElementById(active)
            ?.querySelector("[data-row]")
            ?.getAttribute("data-row")) ||
        "";
      const r = results?.find((x) => `tmdb-${x.kind}-${x.tmdb_id}` === id);
      if (r) {
        e.preventDefault();
        if (r.in_library !== null) {
          onOpenTitle(r.in_library);
          onClose();
        } else if (r.addable) void quickAdd(r);
      }
      const album = albums.data?.albums.find((a) => `album-${a.mbid}` === id);
      if (album) {
        e.preventDefault();
        const held = inLibrary(album);
        if (held !== null) {
          onOpenAlbum(held);
          onClose();
        } else void addFound(album);
      }
      return;
    }
    // Esc goes back one level; at the root it closes.
    if (flow && e.key === "Escape") {
      e.preventDefault();
      pop();
      return;
    }
    // Going back from an empty field: out of a list or page, or out of Add mode. preventDefault also tells the menu to leave the key alone.
    if (
      e.key === "Backspace" &&
      query === "" &&
      e.target === inputRef.current
    ) {
      if (flow) {
        e.preventDefault();
        pop();
      } else if (mode === "add") {
        e.preventDefault();
        setMode("root");
      }
    }
  };

  const crumbs = flow
    ? [
        flow.link
          ? linkName[flow.link.kind]
          : (flow.album ?? flow.result).title,
        ...flow.trail.map(choiceLabel),
      ]
    : [];
  const loading = showLoading && searching && rowCount === 0 && !lookup.isError;

  return (
    <Palette
      onClose={onClose}
      label="Command menu"
      query={query}
      onQueryChange={setQuery}
      onKeyDown={onKeyDown}
      inputRef={inputRef}
    >
      {/* Said again at every level, so a screen reader hears where it is: "Drug Lords › Monitor". */}
      <span role="status" className="sr-only">
        {crumbs.join(" › ")}
      </span>
      {flow?.link ? (
        <YouTubeFlow
          link={flow.link}
          trail={flow.trail}
          query={query}
          inputRef={inputRef}
          addRef={addRef}
          request={request}
          following={following}
          onFollow={(choices) => void follow(flow.link, choices)}
          onDownload={(choices) =>
            void download(flow.link, choices).catch((e: unknown) => {
              // The page shows it while it is open.
              const { url, page } = shown.current;
              if (!page || url !== flow.link.url) downloadFailed(e);
            })
          }
          onPush={push}
          onPop={pop}
        />
      ) : flow?.album ? (
        <AlbumFlow
          album={flow.album}
          query={query}
          inputRef={inputRef}
          addRef={addRef}
          pending={addAlbum.isPending && addAlbum.variables === flow.album.mbid}
          onAdd={() => void addFound(flow.album)}
          onPop={pop}
        />
      ) : flow ? (
        <AddFlow
          result={flow.result}
          trail={flow.trail}
          query={query}
          inputRef={inputRef}
          addRef={addRef}
          onPush={push}
          onPop={pop}
          onAdded={added}
        />
      ) : (
        <>
          <CommandMenuInput
            prefix={
              mode === "add" ? (
                <span className="text-sm text-foreground">Add Title</span>
              ) : undefined
            }
            aria-label={
              mode === "add"
                ? music
                  ? "Search a Movie, Series or album to add"
                  : "Search a Movie or Series to add"
                : "Search, add or run a command"
            }
            placeholder={
              mode === "add"
                ? music
                  ? "Type a title or album, or paste a link…"
                  : "Type a title or paste a YouTube link…"
                : phone
                  ? music
                    ? "Title, album or link"
                    : "Title or YouTube link"
                  : music
                    ? "Search, add a Title or album, paste a link, run a command…"
                    : "Search, add a Title, paste a YouTube link, run a command…"
            }
            hideClose={phone}
            action={
              phone && (
                <Button variant="tertiary" onClick={onClose}>
                  Cancel
                </Button>
              )
            }
          />
          <CommandMenuList
            loading={loading}
            empty={
              lookup.isError && rowCount === 0 ? (
                <Note variant="error" size="small">
                  {lookup.error instanceof ApiError
                    ? lookup.error.message
                    : "The search failed."}
                </Note>
              ) : searchingAlbums ? (
                false
              ) : undefined
            }
          >
            {groups.map((g) => (
              <CommandMenuGroup key={g.heading} heading={g.heading}>
                {g.rows}
              </CommandMenuGroup>
            ))}
            {link && (
              <CommandMenuGroup heading="YouTube">
                <Row
                  icon={<Download />}
                  title="Download from YouTube"
                  sub={linkNote[link.kind]}
                  run={() => {
                    if (!requesting.current.has(link.url)) request.reset();
                    if (!following.isPending) following.reset();
                    startFlow({ link });
                  }}
                />
              </CommandMenuGroup>
            )}
            {found.length > 0 && (
              <CommandMenuGroup heading="Add a Title">{found}</CommandMenuGroup>
            )}
            {albumRows.length > 0 && (
              <CommandMenuGroup heading="Add an Album">
                {albumRows}
              </CommandMenuGroup>
            )}
          </CommandMenuList>
          <Hints
            hints={[
              { label: "Move", keys: [{ key: "↑" }, { key: "↓" }] },
              { label: "Open", keys: [{ key: "↵" }] },
              ...((results && results.length > 0) ||
              (albumRows.length > 0 && albums.data?.albums.length)
                ? [
                    {
                      label: "Add with Defaults",
                      keys: [{ meta: true, key: "↵" }],
                    },
                  ]
                : link
                  ? [
                      {
                        label: "Download with Defaults",
                        keys: [{ meta: true, key: "↵" }],
                      },
                    ]
                  : []),
            ]}
          />
        </>
      )}
    </Palette>
  );
}
