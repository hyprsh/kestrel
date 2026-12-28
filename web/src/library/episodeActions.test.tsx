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
  pickSeason,
} from "../test/series";
import { server } from "../test/server";
import { findToast, toastRegion } from "../test/toasts";
import {
  publishSearchFinished,
  type SearchFinished,
} from "../live/searchFinished";
import { releaseList } from "../test/grabs";
import { actionBar, queryActionBar, runQuiet } from "../test/actionBar";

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
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  const grid = await screen.findByRole("rowgroup", {
    name: "Season 1 episodes",
  });
  return { state, grid, searched, manual };
}

/** Picks `item` from the menu `menu`, an opened row's in the list or one outside it. */
async function choose(grid: HTMLElement | null, menu: string, item: string) {
  await userEvent.click(
    (grid ? within(grid) : screen).getByRole("button", { name: menu }),
  );
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
}

/** One Version's cell of an episode (S01E01), a button whose menu or popover is that Version: `state` is "Wanted", "Have". */
const cellOf = (grid: HTMLElement, code: string, slot: string, state: string) =>
  within(grid).getByRole("button", { name: `${code} ${slot}: ${state}` });

const rowOf = (grid: HTMLElement, name: RegExp) =>
  within(grid).getByRole("row", { name });

describe("the ⋯ menu of an episode", () => {
  afterEach(() => localStorage.clear());

  it("is on every row, and marks its row while it is open", async () => {
    const { grid } = await openSeries();
    expect(
      within(grid).getAllByRole("button", { name: /^S01E0\d Actions$/ }),
    ).toHaveLength(2);
    const menu = within(grid).getByRole("button", { name: "S01E02 Actions" });
    await userEvent.click(menu);
    expect(menu.closest("[role=row]")).toHaveAttribute("data-menu-open");
    await userEvent.keyboard("{Escape}");
    expect(menu.closest("[role=row]")).not.toHaveAttribute("data-menu-open");
  });
});

describe("the monitoring of an episode", () => {
  it("is flipped from the ⋯ menu: Stop Monitoring Episode, then Monitor Episode", async () => {
    const { grid, state } = await openSeries();
    await choose(grid, "S01E01 Actions", "Stop Monitoring Episode");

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

    await choose(grid, "S01E01 Actions", "Monitor Episode");
    await waitFor(() =>
      expect(state.get().sent[1]).toEqual({
        path: "episodes/monitor",
        body: { episode_ids: [2], monitored: true },
      }),
    );
  });

  it("has its cells reached with the arrow keys, and Enter on the row opens the first one", async () => {
    const { grid } = await openSeries();
    const row = within(grid).getByRole("row", { name: /Pilot/ });
    row.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(
      within(row).getByRole("button", { name: "S01E01 HD: Have" }),
    ).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(
      within(row).getByRole("button", { name: "S01E01 4K: Wanted" }),
    ).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(row).toHaveFocus();

    await userEvent.keyboard("{Enter}");
    expect(
      await screen.findByRole("menuitem", {
        name: "Manual Search S01E01 (HD)…",
      }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(
      within(grid).queryAllByRole("checkbox", { checked: true }),
    ).toHaveLength(0);
  });
});

describe("searching from the episode list", () => {
  afterEach(() => localStorage.clear());

  it("has Search All Versions, the monitoring and the delete items in the ⋯ menu of a row", async () => {
    const { grid } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("button", { name: "S01E01 Actions" }),
    );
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
    const { grid, searched } = await openSeries();

    await choose(grid, "S01E01 Actions", "Search All Versions");

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
    expect(
      await findToast("Search started for S01E01 in 4K"),
    ).toBeInTheDocument();
  });

  it("searches one episode in one Version from the menu of its Wanted cell", async () => {
    const { grid, searched } = await openSeries();

    await userEvent.click(cellOf(grid, "S01E01", "4K", "Wanted"));
    expect(
      screen.getByRole("menu", { name: "S01E01 4K: Wanted" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Search S01E01 for 4K" }),
    );

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("says in a Toast when the search of an episode could not start", async () => {
    const { grid } = await openSeries();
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

    await choose(grid, "S01E01 Actions", "Search All Versions");

    expect(
      await findToast("Could not search S01E01: the indexer is down"),
    ).toBeInTheDocument();
  });

  it("cannot search an episode nothing wants, and says why", async () => {
    const { grid } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("button", { name: "S01E02 Actions" }),
    );
    const menu = screen.getByRole("menu", { name: "S01E02 Actions" });
    expect(
      within(menu).getByRole("menuitem", { name: "Search All Versions" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      within(menu).getByText("Nothing here is Wanted"),
    ).toBeInTheDocument();
  });

  it("opens Manual search for one episode from the menu of its Wanted cell", async () => {
    const { grid, manual } = await openSeries();

    await userEvent.click(cellOf(grid, "S01E01", "4K", "Wanted"));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Manual Search S01E01 (4K)…" }),
    );

    const pane = await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
    expect(within(pane).getByText("S01E01")).toBeInTheDocument();
  });

  it("opens Manual search from the cell of an episode not out yet, and from both ⋯ menus of its row", async () => {
    const { grid, manual } = await openSeries();

    // S01E02 has not aired: its cells are buttons all the same.
    await userEvent.click(cellOf(grid, "S01E02", "HD", "Not out yet"));
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Manual Search S01E02 (HD)…" }),
    );
    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 51, body: { season: 1, episode_ids: [3] } },
      ]),
    );
  });

  it("opens Manual search for an episode not out yet from the ⋯ menu of its row, in the Version picked", async () => {
    const { grid, manual } = await openSeries();

    await choose(grid, "S01E02 Actions", "Manual Search (4K)…");

    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 52, body: { season: 1, episode_ids: [3] } },
      ]),
    );
  });

  it("opens Manual search from the popover of a cell with a file", async () => {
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });

    await userEvent.click(cellOf(grid, "S01E01", "HD", "Have"));
    await userEvent.click(
      within(
        await screen.findByRole("dialog", { name: "S01E01 HD file" }),
      ).getByRole("button", { name: "Manual Search…" }),
    );

    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(manual).toEqual([
        { version: 51, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("runs an automatic Upgrade search from the popover of a cell with a file, in that Slot only", async () => {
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });

    await userEvent.click(cellOf(grid, "S01E01", "HD", "Have"));
    await userEvent.click(
      within(
        await screen.findByRole("dialog", { name: "S01E01 HD file" }),
      ).getByRole("button", { name: "Upgrade Search" }),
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

  it("upgrades from the popover of a cell with a file, and says in a Toast it started", async () => {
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
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });
    const upgrade = async () => {
      await userEvent.click(cellOf(grid, "S01E01", "HD", "Have"));
      await userEvent.click(
        within(
          await screen.findByRole("dialog", { name: "S01E01 HD file" }),
        ).getByRole("button", { name: "Upgrade Search" }),
      );
    };

    await upgrade();
    expect(
      await findToast("Upgrade search started for S01E01 in HD"),
    ).toBeInTheDocument();
    expect(searched).toEqual([
      { version: 51, body: { season: 1, episode_ids: [2], upgrade: true } },
    ]);
  });

  it("searches the Wanted episodes of the season from its menu or from the cell of one Version, and opens Manual search from that cell", async () => {
    const { searched, manual } = await openSeries();

    await choose(null, "Season 1 Actions", "Search All Wanted in Season 1");
    await waitFor(() =>
      expect(searched).toEqual([{ version: 52, body: { season: 1 } }]),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Season 1, 4K: 1 Wanted" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Search Season 1 for 4K" }),
    );
    await waitFor(() => expect(searched).toHaveLength(2));

    await userEvent.click(
      screen.getByRole("button", { name: "Season 1, 4K: 1 Wanted" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Manual Search Season 1 (4K)…" }),
    );
    await waitFor(() =>
      expect(manual).toEqual([{ version: 52, body: { season: 1 } }]),
    );
    expect(
      within(
        await screen.findByRole("region", { name: "Manual search" }),
      ).getByText("Season 1"),
    ).toBeInTheDocument();
  });

  it("opens Manual search for a whole season from the ⋯ menu of its row, though nothing in it is Wanted", async () => {
    const { manual } = await openSeries();

    await choose(null, "Season 1 Actions", "Manual Search (HD)…");

    await screen.findByRole("region", { name: "Manual search" });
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

    await choose(
      null,
      "More actions for the selected episodes",
      "Manual Search HD…",
    );
    await waitFor(() =>
      expect(manual).toEqual([{ version: 51, body: { season: 1 } }]),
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

  it("clears the ticks from the bar, and ticks every episode of the season from its menu", async () => {
    const { grid } = await openSeries();
    await choose(null, "Season 1 Actions", "Select All Episodes");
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

  it("opens the menu of a row from the keyboard and Escape closes it", async () => {
    const { grid } = await openSeries();
    const row = rowOf(grid, /Pilot/);
    row.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    const menu = screen.getByRole("menu", { name: "S01E01 Actions" });
    expect(within(menu).getAllByRole("menuitem")[0]).toHaveFocus();
    await userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    // Escape stayed in the menu: the pane is still open.
    expect(
      screen.getByRole("rowgroup", { name: "Season 1 episodes" }),
    ).toBeInTheDocument();
  });

  it("ticks the focused episode with x and Escape clears the ticks first", async () => {
    const { grid } = await openSeries();
    rowOf(grid, /Pilot/).focus();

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
    rowOf(grid, /Pilot/).focus();

    await userEvent.keyboard("s");

    await waitFor(() =>
      expect(searched).toEqual([
        { version: 52, body: { season: 1, episode_ids: [2] } },
      ]),
    );
  });

  it("opens Manual search for the episode under the cursor with m, in its first Wanted Slot", async () => {
    const { grid, manual } = await openSeries();
    rowOf(grid, /Pilot/).focus();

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
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });
    await userEvent.click(cellOf(grid, "S01E01", "HD", "Have"));
    await userEvent.click(
      within(
        await screen.findByRole("dialog", { name: "S01E01 HD file" }),
      ).getByRole("button", { name: "Upgrade Search" }),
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
    const { grid } = await openSeries();

    await choose(grid, "S01E01 Actions", "Search All Versions");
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

    await choose(grid, "S01E01 Actions", "Search All Versions");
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
