import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  getTitle,
  listEpisodes,
  monitorEpisodes,
  patchSeason,
  patchTitle,
} from "@contract/library.ts";
import type { Reply } from "@contract/route.ts";
import {
  detail,
  fakeLibrary,
  row,
  type Sent,
  type TitleDetail,
  type TitleRow,
} from "./library";
import { server } from "./server";
import { on } from "./v2";

type Episode = Reply<typeof listEpisodes>["items"][number];
type Mode = NonNullable<TitleDetail["series_monitor"]>;
type Cell = NonNullable<Episode["versions"]["hd"]>;
type EpisodeFile = NonNullable<Cell["file"]>;

/** An episode file with the facts a Movie's file has; `over` sets what a test cares about. */
export const episodeFile = (
  over: Partial<EpisodeFile> &
    Pick<EpisodeFile, "id" | "path" | "size" | "quality" | "episode_ids">,
): EpisodeFile => ({
  release_name: "Breaking.Bad.S01E01.1080p.WEB-DL.DD5.1.H.264-NTb",
  languages: [],
  video_codec: null,
  hdr: null,
  audio_codec: null,
  audio_channels: null,
  release_group: null,
  imported_at: "2024-10-20T12:00:00Z",
  custom_formats: [],
  ...over,
});

export const cell = (
  state: Cell["state"],
  score: number | null = null,
  file: EpisodeFile | null = null,
  last_search: Cell["last_search"] = null,
): Cell => ({
  state,
  long_missing: false,
  cutoff: null,
  score,
  file,
  last_search,
});

export const episode = (
  id: number,
  season: number,
  number: number,
  name: string,
  over: Partial<Episode> = {},
): Episode => ({
  id,
  season,
  number,
  name,
  primary_name: name,
  air_date: "2008-01-20",
  monitored: season > 0,
  uhd: true,
  versions: {
    hd: cell(season > 0 ? "wanted" : "unmonitored"),
    uhd: cell(season > 0 ? "wanted" : "unmonitored"),
  },
  placeholder: false,
  ...over,
});

export const seriesRow = (id: number, title: string): TitleRow =>
  row(id, title, title, {
    kind: "series",
    slots: {
      hd: {
        version_id: id * 10 + 1,
        profile: "hd-primary",
        state: "wanted",
        long_missing: false,
      },
      uhd: {
        version_id: id * 10 + 2,
        profile: "4k-primary",
        state: "wanted",
        long_missing: false,
      },
    },
  });

/**
 * A Library holding one Series with a Special and two aired episodes of season 1,
 * served with the monitoring endpoints. `sent` records every monitoring call.
 */
export function fakeSeries() {
  const r = seriesRow(5, "Breaking Bad");
  const lib = fakeLibrary([r]);
  const state = {
    mode: "all" as Mode,
    newSeasons: true,
    specials: false,
    episodes: [
      episode(1, 0, 1, "Good Cop Bad Cop"),
      episode(2, 1, 1, "Pilot", {
        versions: { hd: cell("filled", 120), uhd: cell("wanted") },
      }),
      episode(3, 1, 2, "Cat's in the Bag...", {
        air_date: null,
        versions: { hd: cell("unreleased"), uhd: cell("unreleased") },
      }),
    ],
    sent: [] as Sent[],
  };
  const seasons = () =>
    [0, 1].map((n) => ({
      number: n,
      monitored: state.episodes.some((e) => e.season === n && e.monitored),
      uhd: state.episodes.some((e) => e.season === n && e.uhd),
    }));
  server.use(
    on(getTitle, ({ response }) =>
      response(200).json(
        detail(r, {
          kind: "series",
          tvdb_id: 81189,
          series_status: "ended",
          series_monitor: state.mode,
          monitor_new_seasons: state.newSeasons,
          monitor_specials: state.specials,
          seasons: seasons(),
        }),
      ),
    ),
    on(listEpisodes, ({ response }) =>
      response(200).json({ items: state.episodes }),
    ),
    on(monitorEpisodes, async ({ request, response }) => {
      const body = await request.json();
      state.sent.push({ path: "episodes/monitor", body });
      state.episodes = state.episodes.map((e) =>
        body.episode_ids.includes(e.id)
          ? {
              ...e,
              monitored: body.monitored ?? e.monitored,
              uhd: body.uhd ?? e.uhd,
            }
          : e,
      );
      return response(204).empty();
    }),
    on(patchSeason, async ({ params, request, response }) => {
      const body = await request.json();
      state.sent.push({ path: `seasons/${params.season}`, body });
      state.episodes = state.episodes.map((e) =>
        e.season === Number(params.season)
          ? {
              ...e,
              monitored: body.monitored ?? e.monitored,
              uhd: body.uhd ?? e.uhd,
            }
          : e,
      );
      return response(204).empty();
    }),
    on(patchTitle, async ({ request, response }) => {
      const body = await request.json();
      state.sent.push({ path: "titles", body });
      if (body.series_monitor) state.mode = body.series_monitor;
      if (body.monitor_new_seasons !== undefined)
        state.newSeasons = body.monitor_new_seasons;
      if (body.monitor_specials !== undefined)
        state.specials = body.monitor_specials;
      return response(200).json(
        detail(r, {
          kind: "series",
          series_monitor: state.mode,
          monitor_new_seasons: state.newSeasons,
          monitor_specials: state.specials,
          seasons: seasons(),
        }),
      );
    }),
  );
  return { ...state, lib, get: () => state };
}

/** Shows one season of a Series' Title page, by its name ("Season 1", "Specials"). A Series with one season has no buttons for it. */
export async function pickSeason(name: string) {
  const button = screen.queryByRole("button", { name });
  if (button) await userEvent.click(button);
}

/** Opens an episode's sheet from its row ("S01E01"): each Version's actions, its file, and the episode's ⋯ menu. */
export async function openEpisode(code: string) {
  const row = screen.getByRole("row", { name: new RegExp(`^${code} `) });
  await userEvent.click(
    row.querySelector<HTMLElement>("button[data-cell]") as HTMLElement,
  );
  const sheet = await screen.findByRole("dialog", {
    name: new RegExp(`^${code} ·`),
  });
  // Until it has the focus, a key such as Escape goes to the page behind it.
  await waitFor(() => {
    if (!sheet.contains(document.activeElement))
      throw new Error("the episode's sheet does not have the focus");
  });
  return within(sheet);
}

/** Opens the ⋯ menu of an episode, which is in its sheet. */
export async function openEpisodeMenu(code: string) {
  const sheet = await openEpisode(code);
  await userEvent.click(sheet.getByRole("button", { name: `${code} Actions` }));
  return within(await screen.findByRole("menu", { name: `${code} Actions` }));
}
