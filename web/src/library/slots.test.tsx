import { searchVersion } from "@contract/acquire.ts";
import { versionNumber } from "../test/grabs";
// A Title has an HD Version, a 4K one or both: its page draws a column, a cell and a card for each it has.
import { getTitle } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { detail, fakeLibrary, row, version } from "../test/library";
import {
  cell,
  episode,
  episodeFile,
  fakeSeries,
  seriesRow,
} from "../test/series";
import { server } from "../test/server";
import { on } from "../test/v2";
import type { Resolution } from "./slots";
import { goTo } from "../test/goTo";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const versions = (has: Resolution[]) => ({
  hd: has.includes("hd") ? version(51, "hd-primary", "wanted") : null,
  uhd: has.includes("uhd") ? version(52, "4k-primary", "wanted") : null,
});
const cells = (
  hd: ReturnType<typeof cell> | null,
  uhd: ReturnType<typeof cell> | null = null,
) => ({ versions: { hd, uhd } });

afterEach(() => localStorage.clear());

async function openSeriesWith(has: Resolution[] = ["hd", "uhd"]) {
  const state = fakeSeries();
  const r = seriesRow(5, "Breaking Bad");
  server.use(
    on(getTitle, ({ response }) =>
      response(200).json(
        detail(r, {
          kind: "series",
          series_monitor: "all",
          versions: versions(has),
        }),
      ),
    ),
  );
  return state;
}

/** Opens the Series and returns its table once the newest season's episodes are drawn. */
async function show() {
  renderApp();
  await goTo("Library");
  await screen.findByRole("rowgroup", { name: /episodes$/ });
  return screen.getByRole("table", { name: "Seasons" });
}
const seasonRowOf = (table: HTMLElement, n: number) =>
  within(table)
    .getByRole("button", { name: new RegExp(`^Season ${n}:`) })
    .closest<HTMLElement>("[role=row]")!;

describe("a Series with an HD and a 4K Version", () => {
  it.each([
    ["HD only", ["hd"], ["HD"]],
    ["HD and 4K", ["hd", "uhd"], ["HD", "4K"]],
  ] as [string, Resolution[], string[]][])(
    "has a column head and an episode cell for each Version: %s",
    async (_, has, names) => {
      const state = await openSeriesWith(has);
      state.get().episodes = [
        episode(
          2,
          1,
          1,
          "Pilot",
          cells(cell("filled"), has.includes("uhd") ? cell("wanted") : null),
        ),
      ];
      const table = await show();

      for (const n of names)
        expect(
          within(table).getByRole("columnheader", { name: n }),
        ).toBeInTheDocument();
      expect(
        within(table).getAllByRole("columnheader", { name: /^(HD|4K)$/ }),
      ).toHaveLength(names.length);
      const pilot = within(table).getByRole("row", { name: /Pilot/ });
      expect(
        within(pilot).getByRole("button", { name: "S01E01 HD: Have" }),
      ).toBeInTheDocument();
      if (names.length > 1)
        expect(
          within(pilot).getByRole("button", { name: "S01E01 4K: Wanted" }),
        ).toBeInTheDocument();
    },
  );

  it("opens a menu of one Version from its cell: a file for a filled one, Search for just that Version for a Wanted one", async () => {
    const state = await openSeriesWith();
    const file = episodeFile({
      id: 72,
      path: "/media/tv/Breaking Bad/Season 01/Breaking Bad - S01E01 - [HD].mkv",
      size: 2 ** 30,
      quality: "WEBDL-1080p",
      episode_ids: [2],
    });
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("filled", 1, file), cell("wanted"))),
    ];
    const searched: unknown[] = [];
    server.use(
      on(searchVersion, async ({ params, request, response }) => {
        searched.push({
          version: versionNumber(params),
          body: await request.json(),
        });
        return response(202).json({ search_id: "search-1" });
      }),
    );
    const table = await show();
    const pilot = within(within(table).getByRole("row", { name: /Pilot/ }));

    await userEvent.click(
      pilot.getByRole("button", { name: "S01E01 HD: Have" }),
    );
    const pop = await screen.findByRole("dialog", { name: "S01E01 HD file" });
    expect(within(pop).getByText(/\[HD\]\.mkv$/)).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await userEvent.click(
      pilot.getByRole("button", { name: "S01E01 4K: Wanted" }),
    );
    const menu = await screen.findByRole("menu");
    await userEvent.click(
      within(menu).getByRole("menuitem", { name: /^Search S01E01 for 4K/ }),
    );
    expect(
      await screen.findByText("Search started for S01E01 in 4K"),
    ).toBeInTheDocument();
    expect(searched).toEqual([
      { version: 52, body: { season: 1, episode_ids: [2] } },
    ]);
  });

  it("draws a cell per Version in a season row: a check when it has the season, else what is Wanted", async () => {
    const state = await openSeriesWith();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("filled"), cell("filled"))),
      episode(3, 1, 2, "Some", cells(cell("filled"), cell("wanted"))),
    ];
    const table = await show();
    const row = within(seasonRowOf(table, 1));
    expect(
      row.getByRole("button", { name: "Season 1, HD: 2 of 2" }),
    ).toBeInTheDocument();
    expect(
      row.getByRole("button", { name: "Season 1, 4K: 1 Wanted" }),
    ).toHaveTextContent("1");
  });

  it("opens Activity for a downloading Version", async () => {
    const state = await openSeriesWith();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("downloading"), cell("unreleased"))),
    ];
    const table = await show();
    const pilot = within(within(table).getByRole("row", { name: /Pilot/ }));

    expect(
      pilot.getByRole("button", { name: "S01E01 4K: Not out yet" }),
    ).toBeInTheDocument();
    await userEvent.click(
      pilot.getByRole("button", { name: /^S01E01 HD: Downloading/ }),
    );
    expect(
      within(await screen.findByRole("menu")).getByRole("menuitem", {
        name: /Open in Activity/,
      }),
    ).toBeInTheDocument();
  });
});

describe("a Movie with an HD and a 4K Version", () => {
  it("shows a chip per Version in the header and a card per Version, and no Add Version", async () => {
    const r = row(1, "Paddington in Peru", "Paddington in Peru");
    fakeLibrary([r]);
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(detail(r, { versions: versions(["hd", "uhd"]) })),
      ),
    );
    renderApp();
    await goTo("Library");
    const pane = await screen.findByRole("region", {
      name: "Paddington in Peru",
    });
    const chips = within(pane).getByRole("group", { name: "Versions" });
    expect(chips.querySelectorAll("[data-slot]")).toHaveLength(2);
    const cards = within(pane).getByRole("list", { name: "Versions" });
    for (const n of ["HD", "4K"])
      expect(
        within(cards).getByRole("listitem", { name: n }),
      ).toBeInTheDocument();
    expect(
      within(pane).queryByRole("button", { name: "Add Version" }),
    ).not.toBeInTheDocument();
    await userEvent.click(within(chips).getByRole("button", { name: /^4K:/ }));
    const wanted = await screen.findByRole("dialog", { name: "4K Version" });
    expect(
      within(wanted).getByRole("button", { name: "Search" }),
    ).toBeInTheDocument();
    expect(
      within(wanted).getByRole("button", { name: "Manual Search" }),
    ).toBeInTheDocument();
  });
});

describe("a Version that holds no file", () => {
  it("offers Monitor from the cell of an episode that is not monitored", async () => {
    const state = await openSeriesWith(["hd"]);
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        monitored: false,
        ...cells(cell("unmonitored")),
      }),
    ];
    const table = await show();
    await userEvent.click(
      within(table).getByRole("button", { name: "S01E01 HD: Not monitored" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /^Monitor S01E01/ }),
    );
    await waitFor(() =>
      expect(state.get().sent).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [2], monitored: true },
        },
      ]),
    );
  });
});

describe("on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stubPhone = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it("gives a cell its actions in a bottom sheet, leaves a tap on the row alone, and selects all from the season menu", async () => {
    stubPhone();
    const state = await openSeriesWith();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("filled"), cell("wanted"))),
      episode(3, 1, 2, "Cat", cells(cell("filled"), cell("wanted"))),
    ];
    renderApp();
    await goTo("Library");
    await userEvent.click(
      await screen.findByRole("option", { name: /breaking bad/i }),
    );
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });

    expect(
      await screen.findByRole("button", { name: /^Monitoring: / }),
    ).toHaveTextContent("All episodes");
    const pilot = within(within(grid).getByRole("row", { name: /Pilot/ }));
    await userEvent.click(pilot.getByText("Pilot"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(
      pilot.getByRole("button", { name: "S01E01 4K: Wanted" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "S01E01 \u00b7 4K",
    });
    expect(within(sheet).getByText("Search S01E01 for 4K")).toBeInTheDocument();
    // The sheet takes focus a frame after it appears; Escape before that would go to the page behind it.
    await waitFor(() =>
      expect(sheet).toContainElement(document.activeElement as HTMLElement),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Season 1 Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Select All Episodes" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Season 1 Actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Deselect All Episodes" }),
    ).toBeInTheDocument();
  });
});
