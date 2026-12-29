// Choosing 4K per episode: a Series with a 4K Version says which episodes and seasons it fetches in 4K too, and whether new ones are.
import { getTitle } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import { App } from "../App";
import { detail, version } from "../test/library";
import {
  cell,
  episode,
  fakeSeries,
  openEpisode,
  openEpisodeMenu,
  seriesRow,
} from "../test/series";
import { server } from "../test/server";
import { on } from "../test/v2";
import { openFromLibrary } from "../test/openFromLibrary";

afterEach(() => localStorage.clear());

const hdOnly = { hd: cell("wanted"), uhd: cell("unmonitored") };

/** Breaking Bad with a Pilot that is wanted in HD alone, and a second episode that is not monitored. */
async function openSeries(
  episodes = [
    episode(2, 1, 1, "Pilot", { uhd: false, versions: hdOnly }),
    episode(3, 1, 2, "Cat", { monitored: false, uhd: false }),
  ],
) {
  const state = fakeSeries();
  state.get().episodes = episodes;
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await openFromLibrary();
  const grid = await screen.findByRole("rowgroup", {
    name: "Season 1 episodes",
  });
  return { sent: () => state.get().sent, grid };
}

const menuItem = async (button: HTMLElement, name: string) => {
  await userEvent.click(button);
  await userEvent.click(await screen.findByRole("menuitem", { name }));
};

describe("4K per episode", () => {
  it("says an episode is not wanted in 4K, and asks for it from its sheet", async () => {
    const { sent, grid } = await openSeries();
    expect(
      within(grid).getByRole("button", { name: /Pilot.*Not wanted in 4K/ }),
    ).toBeInTheDocument();
    const sheet = await openEpisode("S01E01");
    await userEvent.click(
      sheet.getByRole("button", {
        name: (name) => name.startsWith("Get S01E01 in 4K"),
      }),
    );
    await waitFor(() =>
      expect(sent()).toEqual([
        { path: "episodes/monitor", body: { episode_ids: [2], uhd: true } },
      ]),
    );
  });

  it("monitors an episode that is asked for in 4K, and can stop again", async () => {
    const { sent } = await openSeries();
    const pick = async (name: string) => {
      const menu = await openEpisodeMenu("S01E02");
      await userEvent.click(menu.getByRole("menuitem", { name }));
      await userEvent.keyboard("{Escape}");
    };
    await pick("Get in 4K");
    await waitFor(() =>
      expect(sent()).toEqual([
        {
          path: "episodes/monitor",
          body: { episode_ids: [3], uhd: true, monitored: true },
        },
      ]),
    );
    await pick("Stop Getting in 4K");
    await waitFor(() =>
      expect(sent().at(-1)).toEqual({
        path: "episodes/monitor",
        body: { episode_ids: [3], uhd: false },
      }),
    );
  });

  it("asks for and stops a whole season from its menu", async () => {
    const { sent } = await openSeries();
    const actions = () =>
      screen.getByRole("button", { name: "Season 1 Actions" });
    await menuItem(actions(), "Get Season 1 in 4K");
    await waitFor(() =>
      expect(sent()).toEqual([{ path: "seasons/1", body: { uhd: true } }]),
    );
    await menuItem(actions(), "Stop Getting Season 1 in 4K");
    await waitFor(() =>
      expect(sent().at(-1)).toEqual({
        path: "seasons/1",
        body: { uhd: false },
      }),
    );
  });

  it("asks for the ticked episodes", async () => {
    const { sent, grid } = await openSeries();
    await userEvent.click(
      within(grid).getByRole("checkbox", { name: "Select Season 1 episode 1" }),
    );
    await menuItem(
      screen.getByRole("button", {
        name: "More actions for the selected episodes",
      }),
      "Get in 4K",
    );
    await waitFor(() =>
      expect(sent()).toEqual([
        { path: "episodes/monitor", body: { episode_ids: [2], uhd: true } },
      ]),
    );
  });

  it("says from the Monitored button whether new episodes come in 4K", async () => {
    const { sent } = await openSeries();
    await userEvent.click(
      screen.getByRole("button", { name: /^Monitoring: / }),
    );
    await userEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        name: /^New Episodes in 4K/,
      }),
    );
    await waitFor(() =>
      expect(sent()).toEqual([
        { path: "titles", body: { uhd_new_episodes: true } },
      ]),
    );
  });

  it("offers both halves of a season partly in 4K", async () => {
    const { sent } = await openSeries([
      episode(2, 1, 1, "Pilot", { uhd: false, versions: hdOnly }),
      episode(3, 1, 2, "Cat"),
    ]);
    const actions = () =>
      screen.getByRole("button", { name: "Season 1 Actions" });
    await userEvent.click(actions());
    expect(
      await screen.findByRole("menuitem", {
        name: "Stop Getting Season 1 in 4K",
      }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Get Season 1 in 4K" }),
    );
    await waitFor(() =>
      expect(sent()).toEqual([{ path: "seasons/1", body: { uhd: true } }]),
    );
  });

  it("does not count what is left out of 4K against a season or an episode", async () => {
    const { grid } = await openSeries([
      episode(2, 1, 1, "Pilot", {
        uhd: false,
        versions: { hd: cell("filled"), uhd: cell("unmonitored") },
      }),
      episode(3, 1, 2, "Cat", {
        uhd: false,
        versions: { hd: cell("unreleased"), uhd: cell("unmonitored") },
      }),
      episode(4, 1, 3, "Bag", {
        uhd: false,
        versions: { hd: cell("unreleased"), uhd: cell("unmonitored") },
      }),
    ]);
    expect(
      screen.getByRole("row", { name: /4K not wanted/ }),
    ).toBeInTheDocument();
    expect(
      within(grid).queryByRole("row", { name: /Cat/ }),
    ).not.toBeInTheDocument();
    expect(
      within(grid).getByRole("button", { name: /^2 more, not aired yet/ }),
    ).toBeInTheDocument();
  });

  it("offers none of it for a Series kept in HD alone", async () => {
    const r = seriesRow(5, "Breaking Bad");
    fakeSeries();
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(
          detail(r, {
            kind: "series",
            series_monitor: "all",
            versions: { hd: version(51, "hd-primary", "wanted"), uhd: null },
          }),
        ),
      ),
    );
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await openFromLibrary();
    await screen.findByRole("rowgroup", { name: "Season 1 episodes" });
    await userEvent.click(
      screen.getByRole("button", { name: "Season 1 Actions" }),
    );
    expect(screen.getByRole("menu")).not.toHaveTextContent("4K");
    await userEvent.keyboard("{Escape}");
    await userEvent.click(
      screen.getByRole("button", { name: /^Monitoring: / }),
    );
    expect(await screen.findByRole("menu")).not.toHaveTextContent("4K");
  });
});
