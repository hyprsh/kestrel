import { goTo } from "../test/goTo";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "bun:test";
import { App } from "../App";
import { serveDisplay } from "../test/serveDisplay";
import { cell, episode, fakeSeries } from "../test/series";
import { actionBar, queryActionBar } from "../test/actionBar";
import { openFromLibrary } from "../test/openFromLibrary";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

/** A Series with Seasons 1 to 3 and Specials, two episodes in each of seasons 1 and 3, all aired. Everything is filled, but for Season 1 when `wantedInOne`. */
function fakeLongSeries(wantedInOne = false) {
  const filled = { hd: cell("filled", 100), uhd: cell("filled", 100) };
  const has = (season: number) =>
    wantedInOne && season === 1 ? {} : { versions: filled };
  const state = fakeSeries();
  state.episodes.splice(
    0,
    state.episodes.length,
    episode(1, 0, 1, "Special", has(0)),
    episode(2, 1, 1, "One A", has(1)),
    episode(3, 1, 2, "One B", has(1)),
    episode(4, 2, 1, "Two A", has(2)),
    episode(5, 3, 1, "Three A", has(3)),
    episode(6, 3, 2, "Three B", has(3)),
  );
  return state;
}

async function openGrid() {
  renderApp();
  await openFromLibrary();
  return (await screen.findAllByRole("rowgroup", { name: /episodes$/ }))[0];
}

/** The seasons offered, in order. */
const tabsOf = () =>
  within(screen.getByRole("group", { name: "Season" }))
    .getAllByRole("button")
    .map((b) => b.textContent);
const rowsOf = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole("checkbox", { name: /^Select Season/ })
    .map((c) => c.getAttribute("aria-label")?.replace("Select ", ""));

beforeEach(() => localStorage.clear());

describe("season order in the episode table", () => {
  it("lists Specials, then Season 1, 2 and 3, shows the newest, and the oldest episode first", async () => {
    fakeLongSeries(true);
    await openGrid();
    expect(tabsOf()).toEqual(["Specials", "Season 1", "Season 2", "Season 3"]);
    expect(
      rowsOf(screen.getByRole("rowgroup", { name: "Season 3 episodes" })),
    ).toEqual(["Season 3 episode 1", "Season 3 episode 2"]);
  });

  it("lists Season 3 first, then 2, 1 and Specials, with the newest episode first, with newest first", async () => {
    serveDisplay({ season_order: "newest_first" });
    fakeLongSeries();
    const grid = await openGrid();
    expect(tabsOf()).toEqual(["Season 3", "Season 2", "Season 1", "Specials"]);
    expect(rowsOf(grid)).toEqual(["Season 3 episode 2", "Season 3 episode 1"]);
  });

  it("moves with j and k in the order shown", async () => {
    serveDisplay({ season_order: "newest_first" });
    fakeLongSeries();
    const grid = await openGrid();
    const row = (n: number) =>
      within(grid)
        .getByRole("row", { name: new RegExp(`^S03E0${n} `) })
        .querySelector<HTMLElement>("button[data-cell]")!;
    row(2).focus();
    await userEvent.keyboard("j");
    expect(row(1)).toHaveFocus();
    await userEvent.keyboard("k");
    expect(row(2)).toHaveFocus();
    await userEvent.keyboard("{End}");
    expect(row(1)).toHaveFocus();
  });
});

describe("Settings, Display", () => {
  async function openDisplay() {
    renderApp();
    await goTo("Settings");
    await userEvent.click(await screen.findByRole("link", { name: "General" }));
    return screen.findByRole("region", { name: "Display" });
  }

  it("shows the settings it offers at their defaults", async () => {
    serveDisplay();
    const section = await openDisplay();
    expect(
      within(section).getByRole("combobox", { name: "Season order" }),
    ).toHaveValue("oldest_first");
    expect(
      within(section).queryByRole("combobox", {
        name: "Seasons open by default",
      }),
    ).not.toBeInTheDocument();
    expect(
      within(section).getByRole("combobox", { name: "Manual search sort" }),
    ).toHaveValue("best_first");
    expect(
      within(section).getByRole("combobox", { name: "Upcoming shows" }),
    ).toHaveValue("all");
    expect(
      within(section).getByRole("switch", { name: "Wanted only" }),
    ).not.toBeChecked();
    expect(
      within(section).getByRole("switch", { name: "Hide imported" }),
    ).not.toBeChecked();
  });

  it("names each Manual search sort the way the Manual search Sort menu does", async () => {
    serveDisplay();
    const section = await openDisplay();
    const options = within(
      within(section).getByRole("combobox", { name: "Manual search sort" }),
    ).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Best first",
      "Worst first",
      "Release A to Z",
      "Release Z to A",
      "Quality A to Z",
      "Quality Z to A",
      "Languages A to Z",
      "Languages Z to A",
      "Custom formats: fewest points first",
      "Custom formats: most points first",
      "Smallest first",
      "Largest first",
      "Newest first",
      "Oldest first",
      "Indexer A to Z",
      "Indexer Z to A",
    ]);
  });

  it("saves a change to the server, with nothing kept in the browser", async () => {
    const state = serveDisplay();
    const section = await openDisplay();
    await userEvent.selectOptions(
      within(section).getByRole("combobox", { name: "Season order" }),
      "newest_first",
    );
    await userEvent.selectOptions(
      within(section).getByRole("combobox", { name: "Manual search sort" }),
      "size_desc",
    );
    await userEvent.click(
      within(section).getByRole("switch", { name: "Wanted only" }),
    );
    expect(state.patched).toEqual([]); // a draft until saved
    const bar = actionBar();
    expect(bar).toHaveTextContent(
      "3 unsaved changes · Season order, Manual search sort, Wanted only",
    );
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(state.patched).toHaveLength(1));
    expect(state.patched).toEqual([
      [
        "display",
        {
          season_order: "newest_first",
          manual_search_sort: "size_desc",
          upcoming_filters: { wanted_only: true },
        },
      ],
    ]);
    await waitFor(() => expect(queryActionBar()).not.toBeInTheDocument());
    await waitFor(() =>
      expect(
        within(section).getByRole("combobox", { name: "Season order" }),
      ).toHaveValue("newest_first"),
    );
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("saves Upcoming starts on, and shows it read-only when declared", async () => {
    const state = serveDisplay();
    const section = await openDisplay();
    await userEvent.selectOptions(
      within(section).getByRole("combobox", { name: "Upcoming starts on" }),
      "month",
    );
    expect(state.patched).toEqual([]); // a draft until saved
    await userEvent.click(
      within(actionBar()).getByRole("button", { name: "Save" }),
    );
    await waitFor(() =>
      expect(state.patched).toEqual([
        ["display", { upcoming_display: "month" }],
      ]),
    );
  });

  it("shows what the Config File declares as read-only and leaves the rest editable", async () => {
    serveDisplay({ season_order: "newest_first" }, { season_order: true });
    const section = await openDisplay();
    expect(
      within(section).getByRole("combobox", { name: "Season order" }),
    ).toBeDisabled();
    expect(
      within(section).getByRole("combobox", { name: "Season order" }),
    ).toHaveValue("newest_first");
    expect(
      within(section).getByRole("combobox", { name: "Manual search sort" }),
    ).toBeEnabled();
    expect(
      within(section).getByText(/The Config File sets/),
    ).toBeInTheDocument();
  });
});
