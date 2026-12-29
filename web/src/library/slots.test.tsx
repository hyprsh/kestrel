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
  openEpisode,
  seriesRow,
} from "../test/series";
import { server } from "../test/server";
import { on } from "../test/v2";
import type { Resolution } from "./slots";
import { openFromLibrary } from "../test/openFromLibrary";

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
  await openFromLibrary();
  await screen.findByRole("rowgroup", { name: /episodes$/ });
  return screen.getByRole("table", { name: "Seasons" });
}
describe("a Series with an HD and a 4K Version", () => {
  it.each([
    ["HD only", ["hd"], "Have"],
    ["HD and 4K", ["hd", "uhd"], "Have in HD · 4K Wanted"],
  ] as [string, Resolution[], string][])(
    "says each Version’s state of an episode: %s",
    async (_, has, says) => {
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
      expect(
        within(table).getByRole("button", {
          name: new RegExp(`Pilot.*${says}`),
        }),
      ).toBeInTheDocument();
    },
  );

  it("offers each Version in the sheet: the file of a filled one, Search for just that Version for a Wanted one", async () => {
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
    await show();

    const sheet = await openEpisode("S01E01");
    await userEvent.click(
      sheet.getByRole("button", { name: (n) => n.startsWith("HD · Have") }),
    );
    const pop = await screen.findByRole("dialog", { name: "S01E01 HD file" });
    expect(within(pop).getByText(/\[HD\]\.mkv$/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await userEvent.click(
      sheet.getByRole("button", {
        name: (n) => n.startsWith("Search S01E01 for 4K"),
      }),
    );
    expect(
      await screen.findByText("Search started for S01E01 in 4K"),
    ).toBeInTheDocument();
    expect(searched).toEqual([
      { version: 52, body: { season: 1, episode_ids: [2] } },
    ]);
  });

  it("opens Activity for a downloading Version", async () => {
    const state = await openSeriesWith();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("downloading"), cell("unreleased"))),
    ];
    await show();
    const sheet = await openEpisode("S01E01");
    expect(
      sheet.getByRole("button", {
        name: (n) => n.startsWith("Open in Activity"),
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
    await openFromLibrary("Paddington in Peru");
    const pane = await screen.findByRole("region", {
      name: "Paddington in Peru",
    });
    const chips = within(pane).getByRole("group", { name: "Versions" });
    expect(
      chips.querySelectorAll('[data-slot="hd"], [data-slot="uhd"]'),
    ).toHaveLength(2);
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
  it("offers Monitor in the sheet of an episode that is not monitored", async () => {
    const state = await openSeriesWith(["hd"]);
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", {
        monitored: false,
        ...cells(cell("unmonitored")),
      }),
    ];
    await show();
    const sheet = await openEpisode("S01E01");
    await userEvent.click(
      sheet.getByRole("button", {
        name: (n) => n.startsWith("Monitor S01E01"),
      }),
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

  it("gives an episode its actions in a bottom sheet, and selects all from the season menu", async () => {
    stubPhone();
    const state = await openSeriesWith();
    state.get().episodes = [
      episode(2, 1, 1, "Pilot", cells(cell("filled"), cell("wanted"))),
      episode(3, 1, 2, "Cat", cells(cell("filled"), cell("wanted"))),
    ];
    renderApp();
    await openFromLibrary(/breaking bad/i);
    const grid = await screen.findByRole("rowgroup", {
      name: "Season 1 episodes",
    });

    expect(
      await screen.findByRole("button", { name: /^Monitoring: / }),
    ).toHaveTextContent("All episodes");
    await userEvent.click(
      within(grid).getByRole("button", { name: /Pilot.*4K Wanted/ }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "S01E01 \u00b7 Pilot",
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
