// The Title page on a phone: a header with Back and "…", a small poster with the facts, one main button, then the seasons and their episodes.
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { searchVersion } from "@contract/acquire.ts";
import { App } from "../App";
import { server } from "../test/server";
import { versionNumber } from "../test/grabs";
import { cell, episode, episodeFile, fakeSeries } from "../test/series";
import { openFromLibrary } from "../test/openFromLibrary";
import { on } from "../test/v2";

beforeEach(() => {
  history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 639"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const file = episodeFile({
  id: 72,
  path: "/media/tv/Breaking Bad/Season 01/Breaking Bad - S01E01.mkv",
  size: 2 ** 30,
  quality: "WEBDL-1080p",
  episode_ids: [2],
});

/** A season whose second and third episodes are missing in 4K, the third downloading in HD. */
async function open() {
  const state = fakeSeries();
  state.get().episodes = [
    episode(2, 1, 1, "Pilot", {
      versions: { hd: cell("filled", 100, file), uhd: cell("filled", 100) },
    }),
    episode(3, 1, 2, "Cat", {
      versions: { hd: cell("filled", 100), uhd: cell("wanted") },
    }),
    episode(4, 1, 3, "Gray", {
      versions: { hd: cell("downloading"), uhd: cell("wanted") },
    }),
  ];
  const sent: { version: number; body: unknown }[] = [];
  server.use(
    on(searchVersion, async ({ params, request, response }) => {
      const text = await request.text();
      sent.push({
        version: versionNumber(params),
        body: text ? JSON.parse(text) : null,
      });
      return response(202).json({ search_id: "search-1" });
    }),
  );
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await openFromLibrary(/breaking bad/i);
  const list = await screen.findByRole("rowgroup", {
    name: "Season 1 episodes",
  });
  return { sent, list: within(list) };
}

describe("the Title page on a phone", () => {
  it("has one main button, which searches what is Wanted, and Manual Search in the … menu", async () => {
    const { sent } = await open();
    expect(
      screen.queryByRole("button", { name: "More search options" }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Search 2 Wanted Episodes" }),
    );
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    await userEvent.click(
      screen.getByRole("button", { name: "Title actions" }),
    );
    const menu = within(await screen.findByRole("menu"));
    expect(
      menu.getByRole("menuitem", { name: /^Manual Search: 4K…/ }),
    ).toBeInTheDocument();
    expect(
      menu.getByRole("menuitem", { name: /^Search All Versions/ }),
    ).toBeInTheDocument();
  });

  it("says each episode’s state in words, and opens its actions in a sheet", async () => {
    const { sent, list } = await open();
    expect(
      list.getByRole("button", { name: /Pilot.*Have in HD and 4K/ }),
    ).toBeInTheDocument();
    expect(
      list.getByRole("button", { name: /Gray.*HD downloading · 4K wanted/ }),
    ).toBeInTheDocument();
    await userEvent.click(list.getByRole("button", { name: /Cat.*4K wanted/ }));
    const sheet = within(
      await screen.findByRole("dialog", { name: "S01E02 · Cat" }),
    );
    await userEvent.click(
      sheet.getByRole("button", { name: /Search S01E02 for 4K/ }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ body: { episode_ids: [3] } });
  });

  it("shows a file’s details from the sheet", async () => {
    const { list } = await open();
    await userEvent.click(list.getByRole("button", { name: /Pilot/ }));
    const sheet = within(
      await screen.findByRole("dialog", { name: "S01E01 · Pilot" }),
    );
    await userEvent.click(sheet.getByRole("button", { name: /^HD · Have/ }));
    const pop = await screen.findByRole("dialog", { name: "S01E01 HD file" });
    expect(within(pop).getByText(/S01E01\.mkv$/)).toBeInTheDocument();
  });

  it("filters the episodes from one button", async () => {
    const { list } = await open();
    expect(screen.queryByRole("tablist", { name: "Show episodes" })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Show episodes" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitemradio", { name: /^Wanted/ }),
    );
    await waitFor(() =>
      expect(list.queryByRole("button", { name: /Pilot/ })).toBeNull(),
    );
    expect(list.getByRole("button", { name: /Cat/ })).toBeInTheDocument();
  });

  it("puts the episodes before the Versions", async () => {
    await open();
    const seasons = screen.getByRole("table", { name: "Seasons" });
    const versions = screen.getByRole("list", { name: "Versions" });
    expect(
      seasons.compareDocumentPosition(versions) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
