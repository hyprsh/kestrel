import { on } from "../test/v2";
import { getTitle } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import {
  mapVersions,
  detail,
  fakeLibrary,
  row,
  movieFile,
} from "../test/library";
import { cell, episode, fakeSeries } from "../test/series";
import { server } from "../test/server";
import { openFromLibrary } from "../test/openFromLibrary";

// The Title page's Versions are cards (a Series' the column heads of its table) with a main Button and a "<Slot> Actions" menu; the
// seasons start closed and each row has a season-wide "<Season> Actions" menu.

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

/** Opens the Title named `name` from the Library: a page of its own. */
async function openTitle(name: RegExp) {
  renderApp();
  await openFromLibrary(name);
  return screen.findByRole("region", { name });
}

const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.textContent);
const file = movieFile({
  path: "/data/media/movies/Paddington (2014)/Paddington (2014) - [HD][WEBDL-1080p].mkv",
  size: Math.round(1.6 * 1024 ** 3),
  release_name: "Paddington.2014.1080p.WEB-DL",
  score: 100,
  quality: "WEBDL-1080p",
  video_codec: "H.264",
  languages: ["English"],
  imported_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
});

/** A Series with a season of two Wanted episodes and a second one that is complete, so a row has something to search or nothing. */
function series() {
  const state = fakeSeries(false);
  state.get().episodes = [
    episode(2, 1, 1, "Pilot", {
      versions: { hd: cell("filled", 100), uhd: cell("filled", 100) },
    }),
    episode(3, 2, 1, "Seven Thirty-Seven", {
      versions: { hd: cell("wanted"), uhd: cell("filled", 100) },
    }),
  ];
  return state;
}

function suite(phone = false) {
  /** A Series' Version card, in the list above the table. */
  const seriesCard = (scope: HTMLElement, name: string) =>
    within(within(scope).getByRole("list", { name: "Versions" })).getByRole(
      "listitem",
      { name },
    );
  const seasonRow = (scope: HTMLElement, n: number) =>
    scope.querySelector(`[data-season="${n}"] [role=row]`) as HTMLElement;
  /** The table once its season rows are there. */
  async function seasons(pane: HTMLElement) {
    const table = await within(pane).findByRole("table", { name: "Seasons" });
    await within(table).findAllByRole(
      "button",
      { name: /^Season \d+ Actions$/ },
      { timeout: 5000 },
    );
    return table;
  }
  /** A phone shows one season: picks it. A desktop lists them all. */
  async function show(pane: HTMLElement, n: number) {
    if (phone)
      await userEvent.click(
        within(pane).getByRole("button", { name: `Season ${n}` }),
      );
  }

  it.skipIf(phone)("starts a Series with every Season closed", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    await within(pane).findByRole("table", { name: "Seasons" });
    await within(pane).findAllByRole(
      "button",
      { name: /^Season \d+:/ },
      { timeout: 5000 },
    );
    for (const r of within(pane).getAllByRole("button", {
      name: /^Season \d+:/,
    }))
      expect(r).toHaveAttribute("aria-expanded", "false");
  });

  it.skipIf(phone)(
    "opens the season a link names, and the season of the episode found",
    async () => {
      series();
      history.replaceState(null, "", "/library?open=2");
      const pane = await openTitle(/breaking bad/i);
      expect(
        await within(pane).findByRole(
          "button",
          { name: /^Season 2:/ },
          { timeout: 5000 },
        ),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        within(pane).getByRole("button", { name: /^Season 1:/ }),
      ).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("rings the Movie Version card the link names with ?slot=", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    history.replaceState(null, "", "/library?slot=hd");
    const pane = await openTitle(/paddington/i);
    expect(
      await within(pane).findByRole("listitem", { name: "HD" }),
    ).toHaveAttribute("data-current");
  });

  it("puts a Season’s menu on its row, season-wide: Search All Wanted, Select All, Monitor and the files", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    const table = await seasons(pane);
    await show(pane, 2);
    const two = seasonRow(table, 2);

    await userEvent.click(
      within(two).getByRole("button", { name: "Season 2 Actions" }),
    );
    const menu = screen.getByRole("menu", { name: "Season 2 Actions" });
    expect(names(menu).slice(0, 5)).toEqual([
      "Search All Wanted in Season 2",
      "Manual Search (HD)…",
      "Manual Search (4K)…",
      "Select All Episodes",
      "Stop Monitoring Season 2",
    ]);
    expect(
      within(menu).getByRole("menuitem", { name: /^Delete HD Season/ }),
    ).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");

    await show(pane, 1);
    await userEvent.click(
      within(seasonRow(table, 1)).getByRole("button", {
        name: "Season 1 Actions",
      }),
    );
    expect(
      within(screen.getByRole("menu", { name: "Season 1 Actions" })).getByRole(
        "menuitem",
        { name: /^Search All Wanted in Season 1/ },
      ),
    ).toHaveAttribute("aria-disabled", "true"); // Season 1 has none
  });

  it("ticks the episodes of a closed season from its menu, opening it", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    const table = await seasons(pane);
    await show(pane, 2);
    await userEvent.click(
      within(seasonRow(table, 2)).getByRole("button", {
        name: "Season 2 Actions",
      }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Select All Episodes" }),
    );

    if (!phone)
      expect(
        within(table).getByRole("button", { name: /^Season 2:/ }),
      ).toHaveAttribute("aria-expanded", "true");
    expect(
      await within(table).findByRole("checkbox", {
        name: "Select Season 2 episode 1",
      }),
    ).toBeChecked();
  });

  it("puts a Series Version’s main action and menu on its card", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    await within(pane).findByRole("table", { name: "Seasons" });
    const std = seriesCard(pane, "HD");

    expect(
      within(std).getByRole("button", { name: "Search Now" }),
    ).toBeEnabled(); // a Wanted episode
    await userEvent.click(
      within(std).getByRole("button", { name: "HD Actions" }),
    );
    expect(names(screen.getByRole("menu", { name: "HD Actions" }))).toEqual([
      "Manual Search…",
      "Switch Profile…HD",
      "Show in Log",
      "Remove Version…",
    ]);
  });

  it("puts a Movie Version’s main action and menu on its card, a Filled one searching for an Upgrade", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    server.use(
      on(getTitle, ({ response }) => {
        const d = detail(row(1, "Paddington", "Paddington"));
        return response(200).json({
          ...d,
          versions: mapVersions(d.versions, (v) => ({
            ...v,
            state: "filled",
            file,
          })),
        });
      }),
    );
    const pane = await openTitle(/paddington/i);
    const std = await within(pane).findByRole("listitem", { name: "HD" });

    expect(
      within(std).getByRole("button", { name: "Search for Upgrade" }),
    ).toBeEnabled();
    await userEvent.click(
      within(std).getByRole("button", { name: "HD Actions" }),
    );
    expect(names(screen.getByRole("menu", { name: "HD Actions" }))).toEqual([
      "Manual Search…",
      "File Details…",
      "Switch Profile…HD",
      "Show in Log",
      "Delete Files…",
      "Remove Version…",
    ]);
  });
}

describe("row actions on the Title page", suite);

describe("row actions on the Title page, on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
  suite(true);

  it("shows one season, the newest aired, and the one picked, keeping it in the address", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    const picker = await within(pane).findByRole(
      "group",
      { name: "Season" },
      { timeout: 5000 },
    );
    const pressed = (n: number) =>
      within(picker).getByRole("button", {
        name: `Season ${n}`,
        pressed: true,
      });
    pressed(2);
    expect(
      await within(pane).findByRole("rowgroup", { name: "Season 2 episodes" }),
    ).toBeInTheDocument();
    expect(
      within(pane).queryByRole("rowgroup", { name: "Season 1 episodes" }),
    ).toBeNull();

    await userEvent.click(
      within(picker).getByRole("button", { name: "Season 1" }),
    );
    pressed(1);
    expect(
      await within(pane).findByRole("rowgroup", { name: "Season 1 episodes" }),
    ).toBeInTheDocument();
    expect(new URLSearchParams(location.search).get("open")).toBe("1");
  });

  it("leaves the page where it is scrolled when a season is picked", async () => {
    series();
    const calls: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    // scrollIntoView would move the whole page, not only the picker's row.
    Element.prototype.scrollIntoView = function (this: Element) {
      calls.push(this);
    };
    try {
      const pane = await openTitle(/breaking bad/i);
      await userEvent.click(
        await within(pane).findByRole(
          "button",
          { name: "Season 1" },
          { timeout: 5000 },
        ),
      );
      expect(calls.filter((el) => el.closest("[aria-label='Season']"))).toEqual(
        [],
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("keeps the picked season over Back from a manual search", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    await userEvent.click(
      await within(pane).findByRole(
        "button",
        { name: "Season 1" },
        { timeout: 5000 },
      ),
    );
    await userEvent.click(
      within(pane).getByRole("button", { name: "Season 1 Actions" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Manual Search (HD)…" }),
    );
    await screen.findByRole("heading", { name: "Manual search" });
    history.back();
    expect(
      await screen.findByRole(
        "button",
        { name: "Season 1", pressed: true },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  });

  it("says Monitored once, on its button", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    const pane = await openTitle(/paddington/i);
    await within(pane).findByRole("button", { name: "Monitored" });
    expect(
      within(pane).queryByRole("button", { name: /Kestrel monitoring/ }),
    ).toBeNull();
  });

  it("puts a bar behind the floating buttons once the page scrolls text under them", async () => {
    series();
    const pane = await openTitle(/breaking bad/i);
    const band = pane.parentElement!.querySelector("div") as HTMLElement;
    expect(band).not.toHaveAttribute("data-scrolled");
    pane.scrollTop = 300;
    fireEvent.scroll(pane);
    expect(band).toHaveAttribute("data-scrolled");
    pane.scrollTop = 0;
    fireEvent.scroll(pane);
    expect(band).not.toHaveAttribute("data-scrolled");
  });

  it("shows the season a link names", async () => {
    series();
    history.replaceState(null, "", "/library?open=1");
    const pane = await openTitle(/breaking bad/i);
    expect(
      await within(pane).findByRole(
        "button",
        { name: "Season 1", pressed: true },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  });
});
