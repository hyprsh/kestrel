import { on } from "../test/v2";
import { listRecentlyAdded, listUpcoming } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import type { Reply } from "@contract/route.ts";
import { dayString } from "../api/upcoming";
import { server } from "../test/server";
import { dayLabel } from "../upcoming/state";
import { fakeLibrary, row } from "../test/library";

type Recent = Reply<typeof listRecentlyAdded>["items"][number];
type Upcoming = Reply<typeof listUpcoming>["items"][number];

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const recent = (n: number, over: Partial<Recent> = {}): Recent => ({
  title_id: 40 + n,
  title: `Imported ${n}`,
  year: 2026,
  kind: "movie",
  has_poster: n % 2 === 0,
  resolution: "hd",
  release_name: `Imported.${n}-GRP`,
  score: 100,
  score_delta: null,
  files: 1,
  is_upgrade: false,
  imported_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
  ...over,
});
const fakeRecent = (items: Recent[], total = items.length) =>
  server.use(
    on(listRecentlyAdded, ({ response }) =>
      response(200).json({ items, total }),
    ),
  );

const upcoming = (n: number, over: Partial<Upcoming> = {}): Upcoming => ({
  date: dayString(1),
  kind: "movie",
  title_id: 20 + n,
  title: `Movie ${n}`,
  year: 2026,
  network: null,
  overview: "",
  monitored: true,
  released: true,
  has_poster: true,
  versions: { hd: null, uhd: null },
  release: {
    type: "digital",
    searchable_from: null,
    searchable: true,
    dates: [],
  },
  episode: null,
  ...over,
});
const fakeUpcoming = (items: Upcoming[]) =>
  server.use(
    on(listUpcoming, ({ response }) =>
      response(200).json({
        from: dayString(),
        to: dayString(6),
        items,
        undated: [],
      }),
    ),
  );

const many = <T,>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i + 1));
const url = () => location.pathname + location.search;

beforeEach(() => history.replaceState(null, "", "/"));

describe("Recently added", () => {
  it("is up to three rows with the poster, the name and the Version and age, the week count in the heading", async () => {
    fakeRecent(
      many(10, (n) => recent(n)),
      14,
    );
    renderApp();

    const section = await screen.findByRole("region", {
      name: "Recently added · 14",
    });
    const posters = await within(section).findAllByRole("listitem");
    expect(posters).toHaveLength(3);
    expect(posters[0]).toHaveTextContent("Imported 1");
    expect(posters[0]).toHaveTextContent("3 h ago");
    expect(
      within(posters[0]).getByRole("img", { name: "HD: Have" }),
    ).toBeInTheDocument();
    expect(posters[1].querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("/titles/42/poster"),
    );
    expect(posters[0].querySelector("[data-poster]")).toBeInTheDocument();
    expect(posters[0].querySelector("img")).not.toBeInTheDocument();
  });

  it("opens the Title from its row", async () => {
    fakeRecent([recent(1)]);
    fakeLibrary([row(41, "Imported 1", "Imported 1")]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: /^Recently added/,
    });
    await userEvent.click(
      await within(section).findByRole("button", { name: /Imported 1/ }),
    );

    expect(
      await screen.findByRole("region", { name: /imported 1/i }),
    ).toBeInTheDocument();
  });

  it("links to the Library from the pill below its rows", async () => {
    fakeRecent([recent(1)]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: /^Recently added/,
    });
    await userEvent.click(
      await within(section).findByRole("button", { name: "Open Library" }),
    );

    expect(url()).toBe("/library");
  });

  it("says so in one line when nothing has been imported", async () => {
    fakeRecent([]);
    renderApp();

    expect(
      await screen.findByText("Nothing has been imported yet."),
    ).toBeInTheDocument();
  });
});

describe("Coming this week", () => {
  it("is up to three rows with the poster, the name and the day", async () => {
    fakeUpcoming(many(10, (n) => upcoming(n)));
    renderApp();

    const section = await screen.findByRole("region", {
      name: "Coming this week · 10",
    });
    const posters = await within(section).findAllByRole("listitem");
    expect(posters).toHaveLength(3);
    expect(posters[0]).toHaveTextContent("Movie 1");
    expect(posters[0]).toHaveTextContent(dayLabel(dayString(1)));
    expect(posters[0].querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining("/titles/21/poster"),
    );
  });

  it("draws Version chips only for an entry that is already out", async () => {
    const versions = (state: "unreleased" | "wanted") => ({
      hd: {
        id: 1,
        state,
        wanted_since: null,
        long_missing: false,
        quality: null,
      },
      uhd: null,
    });
    fakeUpcoming([
      upcoming(1, { title: "Soon", versions: versions("unreleased") }),
      upcoming(2, { title: "Out", versions: versions("wanted") }),
    ]);
    renderApp();

    const [soon, out] = await within(
      await screen.findByRole("region", { name: /^Coming this week/ }),
    ).findAllByRole("listitem");
    expect(soon).toHaveTextContent("Soon");
    expect(
      within(soon).queryByRole("img", { name: /^HD:/ }),
    ).not.toBeInTheDocument();
    expect(
      within(out).getByRole("img", { name: "HD: Wanted" }),
    ).toBeInTheDocument();
  });

  it("names the episode of a Series", async () => {
    fakeUpcoming([
      upcoming(1, {
        kind: "series",
        title: "Severance",
        release: null,
        episode: {
          id: 9,
          season: 2,
          number: 4,
          name: "Woe",
          air_at: null,
          markers: [],
        },
      }),
    ]);
    renderApp();

    const [poster] = await within(
      await screen.findByRole("region", { name: /^Coming this week/ }),
    ).findAllByRole("listitem");
    expect(poster).toHaveTextContent("Severance");
    expect(poster).toHaveTextContent("S02E04");
  });

  it("links to Upcoming from the pill below its rows", async () => {
    fakeUpcoming([upcoming(1)]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: /^Coming this week/,
    });
    await userEvent.click(
      await within(section).findByRole("button", { name: "Open Upcoming" }),
    );

    expect(
      await screen.findByRole("list", { name: "Agenda" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/upcoming");
  });

  it("says so in one line when nothing is due", async () => {
    fakeUpcoming([]);
    renderApp();

    expect(
      await screen.findByText("Nothing is due in the next 7 days."),
    ).toBeInTheDocument();
  });
});

describe("Recently added on a phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    history.replaceState(null, "", "/");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is a row of every latest Import as a poster, each opening its Title", async () => {
    fakeRecent([1, 2, 3, 4, 5].map((n) => recent(n)));
    fakeLibrary([row(45, "Imported 5", "Imported 5")]);
    renderApp();
    // The loading card gives way to the row, so wait for a poster before taking the region.
    await screen.findAllByRole("button", { name: /^Imported 5/ });
    const section = screen.getByRole("region", { name: "Recently added · 5" });
    expect(within(section).getAllByRole("listitem")).toHaveLength(5);
    await userEvent.click(
      within(section).getByRole("button", { name: /Imported 5/ }),
    );
    expect(location.pathname).toBe("/library/45");
  });

  it("leads with the posters, then Coming this week, then Recent requests, and j steps through in that order", async () => {
    fakeRecent([recent(1)]);
    fakeUpcoming([upcoming(1)]);
    renderApp();
    const added = await screen.findByRole("region", {
      name: "Recently added · 1",
    });
    const coming = await screen.findByRole("region", {
      name: /^Coming this week ·/,
    });
    expect(
      added.compareDocumentPosition(coming) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const poster = within(added).getByRole("listitem");
    await waitFor(() => expect(poster).toHaveAttribute("aria-current", "true"));
    await userEvent.keyboard("j");
    expect(within(coming).getByRole("listitem")).toHaveAttribute(
      "aria-current",
      "true",
    );
  });
});
