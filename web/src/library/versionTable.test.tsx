import { on } from "../test/v2";
import { searchVersion } from "@contract/acquire.ts";
import { versionNumber } from "../test/grabs";
// A Series' episodes and Version cards: the episodes first, at every width.
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { cell, episode, fakeSeries } from "../test/series";
import { openFromLibrary } from "../test/openFromLibrary";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

beforeEach(() => history.replaceState(null, "", "/"));
afterEach(() => vi.unstubAllGlobals());

type Posted = { version: number; body: unknown };

/** Records Search Now calls. */
function recordSearches() {
  const sent: Posted[] = [];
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
  return sent;
}

/** A Series with a season in which the HD Version has everything and the 4K one is missing its second episode. */
function series() {
  const state = fakeSeries();
  state.get().episodes = [
    episode(2, 1, 1, "Pilot", {
      versions: { hd: cell("filled", 100), uhd: cell("filled", 100) },
    }),
    episode(3, 1, 2, "Cat", {
      versions: { hd: cell("filled", 100), uhd: cell("wanted") },
    }),
    episode(4, 1, 3, "Gray", {
      versions: { hd: cell("downloading"), uhd: cell("wanted") },
    }),
  ];
  return state;
}

describe("the Series page on a wide screen", () => {
  it("names the seasons in full, has the episodes above the Version cards, and no Add Version while every Slot has one", async () => {
    const state = series();
    state.get().episodes.push(episode(5, 2, 1, "Next"));
    renderApp();
    await openFromLibrary(/breaking bad/i);
    const cards = await screen.findByRole("list", { name: "Versions" });
    const table = screen.getByRole("table", { name: "Seasons" });
    expect(
      table.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      await screen.findByRole("button", { name: "Season 1" }),
    ).toHaveTextContent("Season 1");
    expect(screen.queryByRole("button", { name: "Add Version" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Back to Library" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Search \d+ Wanted Episodes$/ }),
    ).toBeInTheDocument();
  });
});

describe("the Series page on a phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });

  it("has the episodes first, and the Version cards after them", async () => {
    series();
    renderApp();
    await openFromLibrary(/breaking bad/i);
    const cards = within(await screen.findByRole("list", { name: "Versions" }));
    expect(
      cards.getAllByRole("listitem").map((c) => c.getAttribute("aria-label")),
    ).toEqual(["HD", "4K"]);
    const table = within(screen.getByRole("table", { name: "Seasons" }));
    expect(table.queryAllByRole("columnheader")).toEqual([]);
    expect(screen.queryByRole("list", { name: "Legend" })).toBeNull();
  });

  it("searches a season in one Version from the season’s menu", async () => {
    series();
    const sent = recordSearches();
    renderApp();
    await openFromLibrary(/breaking bad/i);
    await userEvent.click(
      await screen.findByRole("button", { name: "Season 1 Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: /^Search Season 1 for 4K/ }),
    );
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].version).toBe(52);
  });
});
