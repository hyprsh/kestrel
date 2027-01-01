import { on } from "../test/v2";
import { listReleases, searchVersion } from "@contract/acquire.ts";
import { versionNumber, searchedScope } from "../test/grabs";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import { App } from "../App";
import {
  cell,
  episode,
  episodeFile,
  fakeSeries,
  openEpisode,
  openEpisodeMenu,
  pickSeason,
} from "../test/series";
import { placeOf } from "../place";
import { server } from "../test/server";
import { findToast, toastRegion } from "../test/toasts";
import {
  publishSearchFinished,
  type SearchFinished,
} from "../live/searchFinished";
import { releaseList } from "../test/grabs";
import { actionBar, queryActionBar, runQuiet } from "../test/actionBar";
import { openFromLibrary } from "../test/openFromLibrary";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type Posted = { version: number; body: unknown };

const file = episodeFile({
  id: 70,
  path: "/media/tv/Breaking Bad/Season 01/S01E01.mkv",
  size: 2 ** 30,
  quality: "WEBDL-1080p",
  episode_ids: [2],
});

/** Breaking Bad (HD 51, 4K 52) with Search Now and Manual search answered and recorded. */
async function openSeries() {
  const state = fakeSeries();
  const searched: Posted[] = [];
  const manual: Posted[] = [];
  const read = async (r: Request) => {
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  server.use(
    on(searchVersion, async ({ params, request, response }) => {
      searched.push({
        version: versionNumber(params),
        body: await read(request),
      });
      return response(202).json({ search_id: "search-1" });
    }),
    on(listReleases, async ({ params, request, response }) => {
      manual.push({
        version: versionNumber(params),
        body: searchedScope(request),
      });
      return response(200).json(releaseList());
    }),
  );
  renderApp();
  await openFromLibrary();
  const grid = await screen.findByRole("rowgroup", {
    name: "Season 1 episodes",
  });
  return { state, grid, searched, manual };
}

/** Picks `item` from the menu that the button `menu` opens. */
async function choose(menu: string, item: string) {
  await userEvent.click(screen.getByRole("button", { name: menu }));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
}

/** Picks `item` from an episode's ⋯ menu, in its sheet. */
async function fromMenu(code: string, item: string) {
  const menu = await openEpisodeMenu(code);
  await userEvent.click(menu.getByRole("menuitem", { name: item }));
  // The sheet stays open under its menu: put it away.
  if (screen.queryByRole("dialog", { name: new RegExp(`^${code} ·`) }))
    await userEvent.keyboard("{Escape}");
}

/** Picks what an episode's sheet offers for one Version, by the start of its name. */
async function fromSheet(code: string, item: string) {
  const sheet = await openEpisode(code);
  await userEvent.click(
    sheet.getByRole("button", {
      name: (name) => name.startsWith(item),
    }),
  );
}

/** Opens the file of an episode's Version, from its sheet. */
async function openFile(code: string, slot: string) {
  await fromSheet(code, `${slot} · Have`);
  return within(
    await screen.findByRole("dialog", { name: `${code} ${slot} file` }),
  );
}

const rowOf = (grid: HTMLElement, name: RegExp) =>
  within(grid).getByRole("row", { name });

/** A row focused, as j and k leave it: on its button. */
const focusRow = (grid: HTMLElement, name: RegExp) =>
  rowOf(grid, name).querySelector<HTMLElement>("button[data-cell]")?.focus();

describe("the monitoring of an episode", () => {
  it("is flipped from the ⋯ menu: Stop Monitoring Episode, then Monitor Episode", async () => {
    const { grid, state } = await openSeries();
    await fromMenu("S01E01", "Stop Monitoring Episode");

    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2], monitored: false },
        },
      ]),
    );
    await waitFor(() =>
      expect(within(grid).getByRole("row", { name: /Pilot/ })).toHaveAttribute(
        "data-monitored",
        "off",
      ),
    );
    expect(within(grid).getByRole("row", { name: /Cat/ })).toHaveAttribute(
      "data-monitored",
      "on",
    ); // the others stay

    await fromMenu("S01E01", "Monitor Episode");
    await waitFor(() =>
      expect(state.get().sent[1]).toEqual({
        path: "episodes/monitor",
        body: { episode_ids: [2], monitored: true },
      }),
    );
  });
});

describe("searching from the episode list", () => {
  afterEach(() => localStorage.clear());

  it("has Search All Versions, the monitoring and the delete items in an episode’s ⋯ menu", async () => {
    await openSeries();
    await openEpisodeMenu("S01E01");
    const menu = screen.getByRole("menu", { name: "S01E01 Actions" });
    const items = [
      "Search All Versions",
      "Manual Search (HD)…",
      "Manual Search (4K)…",
      "Stop Monitoring Episode",
      "Stop Getting in 4K",
      "Show in Log",
      "Delete HD Files…",
      "Delete 4K Files…",
    ];
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent),
    ).toEqual(items.map((t) => expect.stringContaining(t)));
  });

  it("searches one episode from Search All Versions, in each Slot that wants it", async () => {
    const { searched } = await openSeries();

    await fromMenu("S01E01", "Search All Versions");

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
    expect(
      await findToast("Search started for S01E01 in 4K"),
    ).toBeInTheDocument();
  });

  it("searches one episode in one Version from its sheet", async () => {
    const { searched } = await openSeries();

    await fromSheet("S01E01", "Search S01E01 for 4K");

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("says in a Toast when the search of an episode could not start", async () => {
    await openSeries();
    server.use(
      on(searchVersion, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "the indexer is down",
          },
          { status: 500 },
        ),
      ),
    );

    await fromMenu("S01E01", "Search All Versions");

    expect(
      await findToast("Could not search S01E01: the indexer is down"),
    ).toBeInTheDocument();
  });

  it("cannot search an episode nothing wants, and says why", async () => {
    await openSeries();
    const menu = await openEpisodeMenu("S01E02");
    expect(
      menu.getByRole("menuitem", { name: "Search All Versions" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(menu.getByText("Nothing here is Wanted")).toBeInTheDocument();
  });

  it("opens Manual search for one episode from its sheet", async () => {
    const { manual } = await openSeries();

    await fromSheet("S01E01", "Manual Search S01E01 (4K)…");

    const pane = await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
    expect(within(pane).getByText("S01E01")).toBeInTheDocument();
  });

  it("opens Manual search from the sheet of an episode not out yet", async () => {
    const { manual } = await openSeries();

    // S01E02 has not aired: its sheet offers it all the same.
    await fromSheet("S01E02", "Manual Search S01E02 (HD)…");
    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 51, body: { season: 1, episode_ids: [3] } },
      ]),
    );
  });

  it("opens Manual search for an episode not out yet from its ⋯ menu, in the Version picked", async () => {
    const { manual } = await openSeries();

    await fromMenu("S01E02", "Manual Search (4K)…");

    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 52, body: { season: 1, episode_ids: [3] } },
      ]),
    );
  });

  it("opens Manual search from the popover of a file", async () => {
    const state = fakeSeries();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        versions: { hd: cell("filled", 120, file), uhd: cell("unreleased") },
      }),
    ];
    const manual: Posted[] = [];
    server.use(
      on(listReleases, async ({ params, request, response }) => {
        manual.push({
          version: versionNumber(params),
          body: searchedScope(request),
        });
        return response(200).json(releaseList());
      }),
    );
    renderApp();
    await openFromLibrary();
    await screen.findByRole("rowgroup", { name: "Season 1 episodes" });

    await userEvent.click(
      (await openFile("S01E01", "HD")).getByRole("button", {
        name: "Manual Search…",
      }),
    );

    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 51, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("runs an automatic Upgrade search from the popover of a file, in that Slot only", async () => {
    const state = fakeSeries();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        versions: { hd: cell("filled", 120, file), uhd: cell("unreleased") },
      }),
    ];
    const manual: Posted[] = [];
    const searched: Posted[] = [];
    server.use(
      on(searchVersion, async ({ params, request, response }) => {
        searched.push({
          version: versionNumber(params),
          body: await request.json(),
        });
        return response(202).json({ search_id: "search-1" });
      }),
      on(listReleases, async ({ params, request, response }) => {
        manual.push({
          version: versionNumber(params),
          body: searchedScope(request),
        });
        return response(200).json(releaseList());
      }),
    );
    renderApp();
    await openFromLibrary();
    await screen.findByRole("rowgroup", { name: "Season 1 episodes" });

    await userEvent.click(
      (await openFile("S01E01", "HD")).getByRole("button", {
        name: "Upgrade Search",
      }),
    );

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 51, body: { season: 1, episode_ids: [2], upgrade: true } },
      ]),
    );
    expect(
      await findToast("Upgrade search started for S01E01 in HD"),
    ).toBeInTheDocument();
    expect(manual).toEqual([]);
  });

  it("upgrades from the popover of a file, and says in a Toast it started", async () => {
    const state = fakeSeries();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        versions: { hd: cell("filled", 120, file), uhd: cell("unreleased") },
      }),
    ];
    const searched: Posted[] = [];
    server.use(
      on(searchVersion, async ({ params, request, response }) => {
        searched.push({
          version: versionNumber(params),
          body: await request.json(),
        });
        return response(202).json({ search_id: "search-1" });
      }),
    );
    renderApp();
    await openFromLibrary();
    await screen.findByRole("rowgroup", { name: "Season 1 episodes" });

    await userEvent.click(
      (await openFile("S01E01", "HD")).getByRole("button", {
        name: "Upgrade Search",
      }),
    );
    expect(
      await findToast("Upgrade search started for S01E01 in HD"),
    ).toBeInTheDocument();
    expect(searched).toEqual([
      { version: 51, body: { season: 1, episode_ids: [2], upgrade: true } },
    ]);
  });

  it("searches the Wanted episodes of the season from its menu, all Versions or one", async () => {
    const { searched } = await openSeries();

    await choose("Season 1 Actions", "Search All Wanted in Season 1");
    await waitFor(() =>
      expect(searched).toEqual([{ version: 52, body: { season: 1 } }]),
    );

    await choose("Season 1 Actions", "Search Season 1 for 4K");
    await waitFor(() => expect(searched).toHaveLength(2));
  });

  it("opens Manual search for a whole season from its ⋯ menu, though nothing in it is Wanted", async () => {
    const { manual } = await openSeries();

    await choose("Season 1 Actions", "Manual Search (HD)…");

    await screen.findByRole("region", { name: "Manual search" });
    expect(
      within(
        await screen.findByRole("region", { name: "Manual search" }),
      ).getByText("Season 1"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(manual).toEqual([{ version: 51, body: { season: 1 } }]),
    );
  });

  it("ticks episodes, a range with shift-click, and searches them together from the bar", async () => {
    const { grid, searched } = await openSeries();
    expect(queryActionBar()).not.toBeInTheDocument();

    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    );
    const bar = actionBar();
    expect(bar).toHaveTextContent("1 selected");
    const user = userEvent.setup();
    await user.keyboard("{Shift>}");
    await user.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 2" }),
    );
    await user.keyboard("{/Shift}");
    expect(actionBar()).toHaveTextContent("2 selected");

    await userEvent.click(
      within(actionBar()).getByRole("button", { name: "Search" }),
    );

    // Only the 4K pilot is Wanted among the two.
    await waitFor(() =>
      expect(searched).toEqual([{ version: 52, body: { episode_ids: [2] } }]),
    );
  });

  it("stops monitoring the ticked episodes from the bar, and opens Manual search for them from its menu", async () => {
    const { grid, manual, state } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    );
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 2" }),
    );

    const bar = actionBar();
    await runQuiet(bar, "Stop Monitoring");
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2, 3], monitored: false },
        },
      ]),
    );

    await choose("More actions for the selected episodes", "Manual Search HD…");
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 51, body: { season: 1, episode_ids: [2, 3] } },
      ]),
    );
    expect(placeOf(location.pathname + location.search).search?.scope).toBe(
      "S01E01,E02",
    );
  });

  it('shows the ticked bar as "N selected" with its clear ×, Search and a ⋯ menu, with Monitor and Stop Monitoring as its quiet actions that act on the ticked episodes', async () => {
    const { grid, state } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    );
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 2" }),
    );
    const bar = actionBar();
    expect(
      within(bar)
        .getAllByRole("button")
        .map((b) => b.textContent || b.getAttribute("aria-label")),
    ).toEqual([
      "Clear Selection",
      "More Actions",
      "Search",
      "More actions for the selected episodes",
    ]);
    expect(bar).toHaveTextContent("2 selected");
    // Both are monitored already: Monitor has nothing to do.
    await userEvent.click(
      within(bar).getByRole("button", { name: "More Actions" }),
    );
    expect(screen.getByRole("menuitem", { name: "Monitor" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.keyboard("{Escape}");

    await runQuiet(bar, "Stop Monitoring");
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2, 3], monitored: false },
        },
      ]),
    );
    await runQuiet(actionBar(), "Monitor");
    await waitFor(() =>
      expect(state.get().sent[1]).toEqual({
        path: "episodes/monitor",
        body: { episode_ids: [2, 3], monitored: true },
      }),
    );
  });

  it("monitors again an episode that only 4K is monitored for", async () => {
    const state = fakeSeries();
    const dropped = state.get().episodes.find((e) => e.id === 2)!;
    dropped.versions = { hd: cell("unmonitored"), uhd: cell("filled", 120) };
    renderApp();
    await openFromLibrary();
    await userEvent.click(
      await screen.findByRole("checkbox", {
        name: "Select Season 1 episode 1",
      }),
    );
    await runQuiet(actionBar(), "Monitor");
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2], monitored: true },
        },
      ]),
    );
  });

  it("clears the ticks from the bar, and ticks every episode of the season from its menu", async () => {
    const { grid } = await openSeries();
    await choose("Season 1 Actions", "Select All Episodes");
    expect(actionBar()).toHaveTextContent("2 selected");

    await userEvent.click(
      screen.getByRole("button", { name: "Clear Selection" }),
    );
    expect(queryActionBar()).not.toBeInTheDocument();
    expect(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    ).not.toBeChecked();
  });

  it("drops the ticks of a season when another tab opens", async () => {
    const { grid } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    );
    expect(actionBar()).toBeInTheDocument();

    await pickSeason("Specials");
    expect(queryActionBar()).not.toBeInTheDocument();
    await pickSeason("Season 1");
    expect(
      within(
        screen.getByRole("rowgroup", { name: "Season 1 episodes" }),
      ).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    ).not.toBeChecked();
  });

  it("ticks the focused episode with x and Escape clears the ticks first", async () => {
    const { grid } = await openSeries();
    focusRow(grid, /Pilot/);

    await userEvent.keyboard("x");
    expect(actionBar()).toBeInTheDocument();
    // The Library's own x (tick the Title, which swaps the pane for the bulk actions) did not fire.
    expect(
      screen.getByRole("rowgroup", { name: "Season 1 episodes" }),
    ).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(queryActionBar()).not.toBeInTheDocument();
    expect(
      screen.getByRole("rowgroup", { name: "Season 1 episodes" }),
    ).toBeInTheDocument();
  });

  it("searches the episode under the cursor with s", async () => {
    const { grid, searched } = await openSeries();
    focusRow(grid, /Pilot/);

    await userEvent.keyboard("s");

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("opens Manual search for the episode under the cursor with m, in its first Wanted Slot", async () => {
    const { grid, manual } = await openSeries();
    focusRow(grid, /Pilot/);

    await userEvent.keyboard("m");

    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });
});

describe("the Toast at the end of a search started here", () => {
  afterEach(() => localStorage.clear());

  const finished = (over: Partial<SearchFinished>): SearchFinished => ({
    error: null,
    search_id: "search-1",
    version_id: 51,
    title_id: 5,
    title: "Breaking Bad",
    upgrade: true,
    outcome: "none",
    grabbed: [],
    ...over,
  });

  async function openUpgrade() {
    const state = fakeSeries();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        versions: { hd: cell("filled", 120, file), uhd: cell("unreleased") },
      }),
    ];
    server.use(
      on(searchVersion, ({ response }) =>
        response(202).json({ search_id: "search-1" }),
      ),
    );
    renderApp();
    await openFromLibrary();
    await screen.findByRole("rowgroup", { name: "Season 1 episodes" });
    await userEvent.click(
      (await openFile("S01E01", "HD")).getByRole("button", {
        name: "Upgrade Search",
      }),
    );
    await findToast("Upgrade search started for S01E01 in HD");
  }

  it("says No better Release found when an Upgrade search ended without a grab, with a link to Manual search", async () => {
    await openUpgrade();

    act(() => publishSearchFinished(finished({})));

    expect(
      await findToast("No better Release found for S01E01 in HD"),
    ).toBeInTheDocument();
    await userEvent.click(
      within(await toastRegion()).getByRole("button", {
        name: "Manual Search",
      }),
    );
    expect(
      await screen.findByRole("region", { name: "Manual search" }),
    ).toBeInTheDocument();
  });

  it("names the Release an Upgrade search grabbed, with a link to the Log", async () => {
    await openUpgrade();

    act(() =>
      publishSearchFinished(
        finished({
          outcome: "grabbed",
          grabbed: ["Breaking.Bad.S01E01.2160p.BluRay-GRP"],
        }),
      ),
    );

    expect(
      await findToast(
        "Grabbed Breaking.Bad.S01E01.2160p.BluRay-GRP for S01E01 in HD",
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(await toastRegion()).getByRole("button", { name: "Open Log" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Log" }),
    ).toBeInTheDocument();
  });

  it("says a failed search failed, and ignores a search another tab started", async () => {
    await openUpgrade();

    act(() =>
      publishSearchFinished(
        finished({
          search_id: "elsewhere",
          outcome: "grabbed",
          grabbed: ["Other.Release"],
        }),
      ),
    );
    act(() =>
      publishSearchFinished(
        finished({ outcome: "failed", error: "No indexer is enabled" }),
      ),
    );

    expect(
      await findToast("Search for S01E01 in HD failed: No indexer is enabled"),
    ).toBeInTheDocument();
    expect(
      within(await toastRegion()).queryByText(/Other.Release/),
    ).not.toBeInTheDocument();
  });

  it("says what a Search Now on a Wanted episode grabbed, or that it found nothing", async () => {
    await openSeries();

    await fromMenu("S01E01", "Search All Versions");
    await findToast("Search started for S01E01 in 4K");
    act(() =>
      publishSearchFinished(
        finished({
          version_id: 52,
          upgrade: false,
          outcome: "grabbed",
          grabbed: ["Breaking.Bad.S01E01.1080p.WEB-DL-GRP"],
        }),
      ),
    );

    expect(
      await findToast(
        "Grabbed Breaking.Bad.S01E01.1080p.WEB-DL-GRP for S01E01 in 4K",
      ),
    ).toBeInTheDocument();

    await fromMenu("S01E01", "Search All Versions");
    act(() =>
      publishSearchFinished(
        finished({
          search_id: "search-1",
          version_id: 52,
          upgrade: false,
          outcome: "none",
        }),
      ),
    );

    expect(
      await findToast("No Release found to grab for S01E01 in 4K"),
    ).toBeInTheDocument();
  });
});
