import { getTitle, listTitles } from "@contract/library.ts";
import { listOffers } from "@contract/acquire.ts";
import { listProfiles } from "@contract/profiles.ts";
import type {
  LookupDetail,
  LookupResult,
  TitleDetail,
  TitleRow,
} from "../api/queries";
import type { Resolution } from "../library/slots";
import { profile, profileList } from "./profiles";
import { server } from "./server";
import { on } from "./v2";

export type { TitleDetail, TitleRow };
export type { LookupResult };
export type Suggestion = LookupDetail;
export type Sent = { path: string; body: unknown };

type Version = NonNullable<TitleDetail["versions"]["hd"]>;
type State = Version["state"];

/** A Version of a fixture row, as the tests write it. */
export type FixtureSlot = {
  version_id: number;
  profile: string;
  state: State;
  long_missing: boolean;
  last_search?: Version["last_search"];
};
/** A fixture row also carries `slots`, the short form the tests write; `versions` is derived from it and `slots` never reaches the app. */
export type FixtureRow = TitleRow & {
  slots: Partial<Record<Resolution, FixtureSlot | null>>;
};

const slot = (profile: string, state: State, id: number): FixtureSlot => ({
  version_id: id,
  profile,
  state,
  long_missing: false,
});

const rowVersions = (slots: FixtureRow["slots"]): TitleRow["versions"] => {
  const of = (s: FixtureSlot | null | undefined) =>
    s
      ? {
          id: s.version_id,
          profile_key: s.profile,
          state: s.state,
          long_missing: s.long_missing,
          wanted_since: null,
          next_search_at: null,
          cutoff: null,
          episodes_have: null,
          episodes_aired: null,
        }
      : null;
  return { hd: of(slots.hd), uhd: of(slots.uhd) };
};

export const row = (
  id: number,
  title: string,
  primary: string,
  over: Partial<FixtureRow> = {},
): FixtureRow => {
  const slots = over.slots ?? { hd: slot("hd-primary", "wanted", id * 10 + 1) };
  return {
    id,
    kind: "movie",
    title,
    primary_title: primary,
    year: 2014,
    has_poster: false,
    monitored: true,
    slots,
    versions: over.versions ?? rowVersions(slots),
    wanted_since: "2026-10-17T12:00:00Z",
    added_at: "2026-10-17T12:00:00Z",
    size: 0,
    searched_at: null,
    wanted_episodes: null,
    ...over,
  };
};

/** A Version of a Title page; `over` sets what a test cares about. */
export const version = (
  id: number,
  profile_key: string,
  state: State,
  over: Partial<Version> = {},
): Version => ({
  id,
  reports: [],
  profile_key,
  state,
  long_missing: false,
  wanted_since: null,
  next_search_at: null,
  cutoff: null,
  added_at: "2026-10-17T12:00:00Z",
  file: null,
  coverage: null,
  last_search: null,
  ...over,
});

/** A Movie's file as its Title page has it; `over` sets what a test cares about. */
export const movieFile = (
  over: Partial<NonNullable<Version["file"]>> = {},
): NonNullable<Version["file"]> => ({
  path: "/data/media/movies/Paddington (2014)/Paddington (2014) - [HD].mkv",
  size: 4 * 2 ** 30,
  release_name: "Paddington.2014.1080p.BluRay.x264-GRP",
  score: 120,
  imported_at: "2026-10-17T12:00:00Z",
  misfit: false,
  quality: "Bluray-1080p",
  languages: [],
  video_codec: null,
  hdr: null,
  audio_codec: null,
  audio_channels: null,
  release_group: null,
  custom_formats: [],
  ...over,
});

/** Changes each Version a Title page has. */
export const mapVersions = (
  of: TitleDetail["versions"],
  change: (v: Version) => Version,
): TitleDetail["versions"] => ({
  hd: of.hd && change(of.hd),
  uhd: of.uhd && change(of.uhd),
});

const detailVersions = (r: TitleRow): TitleDetail["versions"] => {
  const of = (v: TitleRow["versions"]["hd"]) =>
    v
      ? version(v.id, v.profile_key, v.state, {
          wanted_since: r.wanted_since,
          added_at: r.added_at,
        })
      : null;
  return { hd: of(r.versions.hd), uhd: of(r.versions.uhd) };
};

export const detail = (
  r: TitleRow,
  over: Partial<TitleDetail> = {},
): TitleDetail => ({
  id: r.id,
  kind: "movie",
  tmdb_id: 100 + r.id,
  tvdb_id: null,
  imdb_id: `tt00000${r.id}`,
  title: r.title,
  original_title: r.title,
  primary_title: r.primary_title,
  year: r.year,
  original_language: "en",
  overview: `About ${r.title}.`,
  runtime_minutes: 95,
  has_poster: r.has_poster,
  // As the server says: a Series in mode none with nothing monitored is not monitored.
  monitored: over.monitored ?? over.series_monitor !== "none",
  metadata_frozen: false,
  root_folder: "/data/media/movies",
  folder: null,
  added_at: r.added_at,
  refreshed_at: r.added_at,
  series_status: null,
  certification: "PG",
  release_dates: [],
  series_monitor: null,
  monitor_new_seasons: null,
  monitor_specials: null,
  uhd_new_episodes: null,
  seasons: [],
  requests: [],
  ratings: [],
  versions: detailVersions(r),
  ...over,
});

/** A row as GET /titles lists it: without the fixture's short form. */
const listed = (r: TitleRow & Partial<Pick<FixtureRow, "slots">>): TitleRow => {
  const { slots: _slots, ...rest } = r;
  return rest;
};

const profileNames: Record<string, string> = {
  "hd-primary": "HD",
  "any-primary": "Any",
  "4k-primary": "4K",
};

const libraryProfiles = () =>
  Object.entries(profileNames).map(([key, name]) =>
    profile(key, name, { resolution: key.startsWith("4k") ? "uhd" : "hd" }),
  );

/** A Library of titles served by GET /titles and GET /titles/{id}. */
export function fakeLibrary(
  initial: (TitleRow & Partial<Pick<FixtureRow, "slots">>)[],
) {
  const state = { rows: initial, sent: [] as Sent[] };
  server.use(
    on(listTitles, ({ response }) =>
      response(200).json({ items: state.rows.map(listed), next_cursor: null }),
    ),
    on(getTitle, ({ params, response }) => {
      const r = state.rows.find((x) => x.id === Number(params.id));
      return r
        ? response(200).json(detail(r))
        : response("default").json(
            {
              type: "about:blank",
              title: "not found",
              status: 404,
              code: "not_found",
              detail: "No such Title",
            },
            { status: 404 },
          );
    }),
    on(listOffers, ({ response }) => response(200).json({ items: [] })),
    on(listProfiles, ({ response }) =>
      response(200).json(profileList(libraryProfiles())),
    ),
  );
  return state;
}
