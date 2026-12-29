import { on } from "../test/v2";
import {
  addTitle,
  lookup,
  lookupSeriesOverview,
  lookupTitle,
} from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import {
  detail,
  fakeLibrary,
  row,
  type LookupResult,
  type Sent,
} from "../test/library";
import {
  cell,
  episodeFile,
  fakeSeries,
  openEpisode,
  openEpisodeMenu,
  pickSeason,
  seriesRow,
} from "../test/series";
import { server } from "../test/server";
import { openFromLibrary } from "../test/openFromLibrary";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const result = (
  id: number,
  title: string,
  over: Partial<LookupResult> = {},
): LookupResult => ({
  kind: "series",
  tmdb_id: id,
  tvdb_id: 1000 + id,
  title,
  year: 2008,
  poster: null,
  in_library: null,
  addable: true,
  not_addable_reason: null,
  network: null,
  origin_country: null,
  seasons: null,
  runtime_minutes: null,
  ratings: [],
  ...over,
});

function fakeSeriesLookup() {
  const lib = fakeLibrary([]);
  const sent: Sent[] = [];
  server.use(
    on(lookup, ({ response }) =>
      response(200).json({
        items: [
          result(1396, "Breaking Bad"),
          result(9001, "Orphan Show", {
            tvdb_id: null,
            addable: false,
            not_addable_reason: "not_on_tvdb",
          }),
        ],
        did_you_mean: null,
      }),
    ),
    on(lookupSeriesOverview, ({ response }) =>
      response("default").json(
        {
          type: "about:blank",
          title: "not found",
          status: 404,
          detail: "Kestrel could not find this Series on TheTVDB",
          code: "not_on_tvdb",
        },
        { status: 404 },
      ),
    ),
    on(lookupTitle, ({ params, response }) =>
      response(200).json({
        kind: "series",
        tmdb_id: Number(params.tmdb_id),
        title: "Breaking Bad",
        year: 2008,
        overview: "",
        in_library: null,
        certification: "TV-MA",
        certification_country: "US",
        versions: { hd: "hd-primary", uhd: null },
        ratings: [],
        poster: null,
        runtime_minutes: null,
        genres: [],
      }),
    ),
    on(addTitle, async ({ request, response }) => {
      const body = await request.json();
      sent.push({ path: "titles", body });
      const added = seriesRow(8, "Breaking Bad");
      lib.rows = [added, ...lib.rows];
      return response(201).json(
        detail(added, { kind: "series", series_monitor: "future" }),
      );
    }),
  );
  return { sent };
}

async function searchBreaking() {
  await screen.findByRole("navigation");
  await userEvent.keyboard("{Control>}k{/Control}");
  const menu = await screen.findByRole("dialog", { name: /command menu/i });
  await userEvent.keyboard("break");
  return menu;
}

describe("adding a Series from the command menu", () => {
  it("greys out a Series that is not on TheTVDB, says why and cannot add it", async () => {
    const f = fakeSeriesLookup();
    renderApp();
    const menu = await searchBreaking();

    const orphan = await within(menu).findByRole("option", {
      name: /orphan show/i,
    });
    expect(orphan).toHaveAttribute("aria-disabled", "true");
    expect(orphan).toHaveTextContent("Not Found on TheTVDB");
    await userEvent.click(orphan);
    expect(
      within(menu).queryByText(/^Add Orphan Show/),
    ).not.toBeInTheDocument();
    expect(f.sent).toHaveLength(0);

    // The arrows skip it, so Enter cannot add it either: the highlight stays on the Series that can be added.
    await userEvent.keyboard("{ArrowDown}");
    expect(orphan).not.toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(
      within(menu).queryByText(/^Add Orphan Show/),
    ).not.toBeInTheDocument();
    expect(f.sent).toHaveLength(0);
  });

  it("adds a Series with a monitoring mode chosen in its page", async () => {
    const f = fakeSeriesLookup();
    renderApp();
    const menu = await searchBreaking();
    await userEvent.click(
      await within(menu).findByRole("option", { name: /breaking bad/i }),
    );

    await userEvent.click(
      await within(menu).findByRole("option", { name: /^Monitor/ }),
    );
    await userEvent.click(
      within(menu).getByRole("option", { name: /^Future Episodes Only/ }),
    ); // the overview is not there, so only the modes without seasons
    await userEvent.click(
      await within(menu).findByRole("option", { name: /^Add Series/ }),
    );

    await waitFor(() => expect(f.sent).toHaveLength(1));
    expect(f.sent[0].body).toEqual({
      kind: "series",
      tmdb_id: 1396,
      versions: { hd: "hd-primary", uhd: null },
      series_monitor: "future",
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });
});

async function openSeries() {
  const state = fakeSeries();
  // The Pilot's HD file, so its check opens the file's details.
  const pilot = state.get().episodes[1];
  pilot.versions = {
    ...pilot.versions,
    hd: cell(
      "filled",
      120,
      episodeFile({
        id: 9,
        path: "/tv/Breaking Bad/S01E01.mkv",
        size: 2 << 30,
        quality: "WEBDL-1080p",
        episode_ids: [2],
      }),
    ),
  };
  renderApp();
  await openFromLibrary();
  const grid = await screen.findByRole("rowgroup", {
    name: "Season 1 episodes",
  });
  return { state, grid };
}

describe("the episode list", () => {
  it("shows a row per episode of the season shown, saying each Version’s state", async () => {
    const { grid } = await openSeries();
    expect(
      within(grid).getByRole("button", {
        name: /Pilot.*Have in HD · 4K Wanted/,
      }),
    ).toBeInTheDocument();
    expect(
      within(grid).getByRole("button", {
        name: /Cat's in the Bag.*Not out yet/,
      }),
    ).toBeInTheDocument();
    // Specials are another season, not rows of this list.
    expect(
      within(grid).queryByRole("row", { name: /Good Cop Bad Cop/ }),
    ).not.toBeInTheDocument();
    await pickSeason("Specials");
    const special = within(
      screen.getByRole("rowgroup", { name: "Specials episodes" }),
    ).getByRole("row", { name: /Good Cop Bad Cop/ });
    expect(special).toHaveTextContent("Not monitored");
    expect(special).toHaveAttribute("data-monitored", "off");
  });

  it("has an episode menu that monitors the episode or stops", async () => {
    const { state, grid } = await openSeries();
    const menu = await openEpisodeMenu("S01E01");
    await userEvent.click(
      menu.getByRole("menuitem", { name: "Stop Monitoring Episode" }),
    );
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2], monitored: false },
        },
      ]),
    );
    await waitFor(() =>
      expect(grid.querySelector('[data-episode="2"]')).toHaveAttribute(
        "data-monitored",
        "off",
      ),
    );
  });

  it("is operated from the keyboard: j/k and the arrows move rows, x ticks, Enter opens the episode", async () => {
    const { grid } = await openSeries();
    const row = (name: RegExp) =>
      within(grid)
        .getByRole("row", { name })
        .querySelector<HTMLElement>("button[data-cell]") as HTMLElement;
    await act(async () => row(/Pilot/).focus());
    await userEvent.keyboard("x");
    expect(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    ).toBeChecked();
    await userEvent.keyboard("{ArrowDown}");
    expect(row(/Cat's in the Bag/)).toHaveFocus();
    await userEvent.keyboard("k");
    expect(row(/Pilot/)).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(row(/Cat's in the Bag/)).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(row(/Pilot/)).toHaveFocus();
    await userEvent.keyboard("{Escape}"); // the ticks go first
    await userEvent.keyboard("{Enter}");
    expect(
      await screen.findByRole("dialog", { name: "S01E01 · Pilot" }),
    ).toBeInTheDocument();
  });

  it("has one Tab stop for the list, the row under the cursor, and keeps the sheet’s keys to itself", async () => {
    const { grid } = await openSeries();
    const rows = () =>
      Array.from(grid.querySelectorAll<HTMLElement>("button[data-cell]"));
    expect(rows().map((r) => r.tabIndex)).toEqual([0, -1]);
    await act(async () => rows()[0].focus());
    await userEvent.keyboard("j");
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, 0]);

    const sheet = await openEpisode("S01E02");
    await act(async () =>
      sheet.getByRole("button", { name: "S01E02 Actions" }).focus(),
    );
    await userEvent.keyboard("xk");
    expect(grid.querySelectorAll("[role=row][data-selected]")).toHaveLength(0);
    expect(
      screen.getByRole("dialog", { name: /^S01E02 ·/ }),
    ).toBeInTheDocument();
  });

  it("changes the monitoring mode from the Monitored button of the header", async () => {
    const { state } = await openSeries();
    await userEvent.click(
      await screen.findByRole("button", { name: /^Monitoring: / }),
    );
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: /^Not monitored/ }),
    );
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        { path: "titles", body: { series_monitor: "none" } },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Monitoring: / }),
      ).toHaveTextContent("Not monitored"),
    );
  });

  it("is not shown for a Movie", async () => {
    fakeLibrary([row(1, "Heat", "Heat")]);
    renderApp();
    await openFromLibrary();
    await screen.findByRole("heading", { name: "Heat" });
    expect(
      screen.queryByRole("rowgroup", { name: /episodes$/ }),
    ).not.toBeInTheDocument();
  });
});
