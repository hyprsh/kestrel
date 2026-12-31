import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import type { SearchStatus } from "../api/search";
import { lastPassOf, passOf } from "../test/search";
import { nowLine, SearchProgress } from "./SearchProgress";

const status = (over: Partial<SearchStatus> = {}): SearchStatus => ({
  due: { versions: 9, episodes: 0, upgrades: 0 },
  pass: null,
  next_pass_at: null,
  last_pass: null,
  upgrades_per_pass: 5,
  indexers: [],
  ...over,
});

const current = {
  title_id: 7,
  title: "Breaking Bad",
  has_poster: false,
  resolution: "hd" as const,
  season: 5,
  episode: 11,
  episodes: 1,
  releases: 14,
};

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

describe("the search progress row", () => {
  it("shows what is searched now, the bar, the counts, the time left and the Releases checked", async () => {
    const open = vi.fn();
    render(
      <SearchProgress
        status={status({
          pass: passOf({
            started_at: ago(4),
            done: 4,
            total: 12,
            current,
            releases_seen: 418,
            grabbed: 1,
          }),
        })}
        onOpenTitle={open}
      />,
    );

    const row = screen.getByLabelText("Search pass");
    expect(row).toHaveTextContent("Searching Wanted");
    expect(row).toHaveTextContent(
      "Now: Breaking Bad · S05E11 · HD · 14 releases so far",
    );
    expect(
      within(row).getByRole("progressbar", { name: "Search progress" }),
    ).toBeInTheDocument();
    expect(row).toHaveTextContent("4 of 12 Wanted · about 8 min left");
    expect(row).toHaveTextContent("418 releases checked · 1 Grab so far");
    await userEvent.click(
      within(row).getByRole("button", { name: /Breaking Bad/ }),
    );
    expect(open).toHaveBeenCalledWith(7);
  });

  it.each([
    [
      "a Movie",
      { season: null, episode: null, episodes: 0, releases: 1 },
      {},
      "Breaking Bad · HD · 1 release so far",
    ],
    [
      "several episodes of a season",
      { episode: null, episodes: 3 },
      {},
      "Breaking Bad · S05 · 3 Wanted episodes · HD · 14 releases so far",
    ],
    [
      "several seasons in both Versions",
      { season: null, episode: null, episodes: 12, resolution: null },
      {},
      "Breaking Bad · 12 Wanted episodes · 14 releases so far",
    ],
    [
      "an Upgrade search, whose episodes are not Wanted",
      { season: null, episode: null, episodes: 12, releases: 0 },
      { done: 12, upgrades_total: 5 },
      "Breaking Bad · 12 episodes · HD · 0 releases so far",
    ],
  ])("names what is searched for: %s", (_, what, over, line) => {
    const text = nowLine(
      passOf({ current: { ...current, ...what }, ...over }),
    )!;
    expect(text.replaceAll("\u00a0", " ")).toBe(line);
    expect(text).toMatch(/\d\u00a0releases?\u00a0so\u00a0far$/);
  });

  it("hides the time left until two items are done", () => {
    render(
      <SearchProgress
        status={status({
          pass: passOf({ started_at: ago(1), done: 1, total: 12, current }),
        })}
      />,
    );

    expect(screen.getByLabelText("Search pass")).toHaveTextContent(
      "1 of 12 Wanted",
    );
    expect(screen.getByLabelText("Search pass")).not.toHaveTextContent("left");
  });

  it("has no Now line between items", () => {
    render(
      <SearchProgress
        status={status({ pass: passOf({ done: 3, total: 12, current: null }) })}
      />,
    );

    expect(screen.getByLabelText("Search pass")).not.toHaveTextContent("Now:");
  });

  it("counts the Upgrade searches once the Wanted ones are done", () => {
    render(
      <SearchProgress
        status={status({
          pass: passOf({
            started_at: ago(6),
            done: 12,
            total: 12,
            upgrades_done: 2,
            upgrades_total: 5,
          }),
        })}
      />,
    );

    const row = screen.getByLabelText("Search pass");
    expect(row).toHaveTextContent("Searching Upgrades");
    expect(row).toHaveTextContent("2 of 5 Upgrades · about");
  });
});

describe("the search lines between passes", () => {
  it("says what waits, when the next pass starts and how the last one went", () => {
    render(
      <SearchProgress
        status={status({
          due: { versions: 12, episodes: 0, upgrades: 0 },
          next_pass_at: new Date(Date.now() + 5 * 60_000).toISOString(),
          last_pass: lastPassOf(),
        })}
      />,
    );

    expect(screen.queryByLabelText("Search pass")).not.toBeInTheDocument();
    expect(
      screen.getByText("12 Wanted waiting · next pass in 5 min"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /^Last pass \d{1,2}:\d{2}.*: 12 searched · 418 releases checked · 2 Grabs · took 3 min$/,
      ),
    ).toBeInTheDocument();
  });

  it("adds the Upgrade searches a pass made", () => {
    render(
      <SearchProgress
        status={status({ last_pass: lastPassOf({ upgrades: 3 }) })}
      />,
    );

    expect(
      screen.getByText(
        /12 searched · 3 Upgrade searches · 418 releases checked/,
      ),
    ).toBeInTheDocument();
  });

  it("shows no last pass before the first", () => {
    render(
      <SearchProgress
        status={status({ due: { versions: 0, episodes: 0, upgrades: 0 } })}
      />,
    );

    expect(screen.getByText("Nothing waiting")).toBeInTheDocument();
    expect(screen.queryByText(/Last pass/)).not.toBeInTheDocument();
  });
});

describe("the gap between search requests", () => {
  const indexer = (
    name: string,
    waiting_ms: number,
  ): SearchStatus["indexers"][number] => ({
    instance_id: name.length,
    name,
    search_used: 10,
    search_max: null,
    held: null,
    held_until: null,
    gap_ms: 2000,
    gap_widened: false,
    waiting_until: new Date(Date.now() + waiting_ms).toISOString(),
  });

  it("says which indexer a running search is waiting for, and how long", () => {
    render(
      <SearchProgress
        status={status({
          pass: passOf({ done: 3, total: 12 }),
          indexers: [indexer("NZBgeek", 4_200), indexer("Alpha", -1_000)],
        })}
      />,
    );

    const row = screen.getByLabelText("Search pass");
    expect(row).toHaveTextContent("Waiting for NZBgeek, 4 s");
    expect(row).not.toHaveTextContent("Waiting for Alpha");
  });

  it("shows no waiting line while no request waits", () => {
    render(
      <SearchProgress
        status={status({
          pass: passOf({ done: 3, total: 12 }),
          indexers: [indexer("NZBgeek", -1_000)],
        })}
      />,
    );

    expect(screen.getByLabelText("Search pass")).not.toHaveTextContent(
      "Waiting for",
    );
  });
});
