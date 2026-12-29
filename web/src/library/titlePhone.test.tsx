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
async function open(episodes?: ReturnType<typeof episode>[]) {
  const state = fakeSeries();
  state.get().episodes = episodes ?? [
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
      list.getByRole("button", { name: /Gray.*HD Downloading · 4K Wanted/ }),
    ).toBeInTheDocument();
    await userEvent.click(
      list.getByRole("button", { name: /Cat.*Have in HD · 4K Wanted/ }),
    );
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

  it("closes the sheet for a deletion and does not bring it back", async () => {
    const { list } = await open();
    await userEvent.click(list.getByRole("button", { name: /Pilot/ }));
    await userEvent.click(
      await screen.findByRole("button", { name: "S01E01 Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /^Delete HD Files/ }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says when an episode airs, a 4K that is off and the original name", async () => {
    const { list } = await open([
      episode(5, 1, 4, "Vatos", {
        primary_name: "Vatos (translated)",
        uhd: false,
        versions: { hd: cell("filled", 100), uhd: cell("unmonitored") },
      }),
      episode(6, 1, 5, "Later", {
        air_date: "2999-01-05",
        versions: { hd: cell("unreleased"), uhd: cell("unreleased") },
      }),
    ]);
    expect(
      list.getByRole("button", {
        name: /Vatos.*Have in HD · Not wanted in 4K/,
      }),
    ).toBeInTheDocument();
    await userEvent.click(list.getByRole("button", { name: /Vatos/ }));
    const off = await screen.findByRole("dialog");
    expect(within(off).getByText("Vatos")).toBeInTheDocument();
    await waitFor(() =>
      expect(off).toContainElement(document.activeElement as HTMLElement),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(
      list.getByRole("button", { name: /Later.*Airs Jan 5, 2999/ }),
    );
    const later = within(await screen.findByRole("dialog"));
    expect(later.getAllByText(/Jan 5, 2999/)).toHaveLength(1);
  });

  it("offers each thing once in the sheet of an episode that is not monitored", async () => {
    const { list } = await open([
      episode(5, 1, 4, "Off", {
        monitored: false,
        versions: { hd: cell("unmonitored"), uhd: cell("unmonitored") },
      }),
    ]);
    await userEvent.click(list.getByRole("button", { name: /Off/ }));
    const sheet = within(await screen.findByRole("dialog"));
    expect(
      sheet.getAllByRole("button", { name: /^Monitor S01E04/ }),
    ).toHaveLength(1);
  });

  it("moves between episodes with the arrow keys", async () => {
    const { list } = await open();
    list.getByRole("button", { name: /Pilot/ }).focus();
    await userEvent.keyboard("{ArrowDown}");
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain("Cat"),
    );
  });

  it("says each Version’s share of the season on its row", async () => {
    await open();
    expect(screen.getByText("HD 2 of 3 · 4K 1 of 3")).toBeInTheDocument();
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
