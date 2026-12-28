import { getSearchStatus } from "@contract/acquire.ts";
import { listQueue } from "@contract/acquire.ts";
import { on } from "../test/v2";
import {
  listRecentlyAdded,
  listTitles,
  listUpcoming,
} from "@contract/library.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import type { Reply } from "@contract/route.ts";
import { dayString } from "../api/upcoming";
import { row as titleRow } from "../test/library";
import { fakeRequests, request } from "../test/requests";
import { lastPassOf, passOf } from "../test/search";
import { queueItem, rawQueueItem } from "../test/queue";
import { server } from "../test/server";
import { RecentlyAdded } from "./ComingRecent";
import { getAttention } from "@contract/health.ts";

type Recent = Reply<typeof listRecentlyAdded>["items"][number];

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const recent = (over: Partial<Recent>): Recent => ({
  title_id: 7,
  title: "Paddington",
  year: 2014,
  kind: "movie",
  has_poster: false,
  resolution: "hd",
  release_name: "Paddington.2014.1080p.BluRay-GRP",
  score: 250,
  score_delta: null,
  files: 1,
  is_upgrade: false,
  imported_at: "2026-10-17T12:00:00Z",
  ...over,
});

describe("Overview rows", () => {
  it("shows the Version and age of a recent Import in its row", () => {
    // The list alone, from a filled cache: nothing to wait for, so no boot of the whole App
    // to race on a loaded machine.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    client.setQueryData(["titles", "recent"], {
      items: [
        recent({ is_upgrade: true, score_delta: 150 }),
        recent({ title_id: 8, title: "Arrival", resolution: "uhd" }),
      ],
      total: 2,
    });
    render(
      <QueryClientProvider client={client}>
        <RecentlyAdded
          onOpenTitle={() => {}}
          nav={{ base: 0, sel: -1, select: () => {} }}
        />
      </QueryClientProvider>,
    );

    const [first, second] = within(
      screen.getByRole("region", { name: "Recently added · 2" }),
    ).getAllByRole("listitem");
    expect(first).toHaveTextContent("Paddington");
    expect(second).toHaveTextContent("Arrival");
    expect(second).toHaveTextContent("4K");
  });

  it("moves one selection with j through Happening now (Needs attention, Downloading, Wanted), Recently added, Recent requests and Coming this week, in reading order", async () => {
    server.use(
      on(getAttention, ({ response }) =>
        response(200).json({
          count: 1,
          severity: "warning",
          rows: [
            {
              id: "health-2",
              severity: "warning",
              kind: "exdev",
              subject: {
                title_id: null,
                version_id: null,
                grab_id: null,
                plugin_instance_id: null,
              },
              message: "Imports copy instead of moving",
              since: "2026-10-18T09:30:00Z",
              count: 1,
              actions: [],
            },
          ],
          long_missing: { count: 0, items: [] },
          originals: { count: 0, items: [] },
        }),
      ),
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [
            rawQueueItem(
              queueItem({
                title: "Heat",
                release_name: "Heat.1995-GRP",
                year: 1995,
              }),
            ),
          ],
          stalled: [],
        }),
      ),
      on(listTitles, ({ response }) =>
        response(200).json({
          items: [titleRow(4, "Alien", "Alien")],
          next_cursor: null,
        }),
      ),
      on(listUpcoming, ({ response }) =>
        response(200).json({
          from: dayString(),
          to: dayString(6),
          items: [
            {
              date: dayString(1),
              kind: "movie",
              title_id: 9,
              title: "Dune",
              year: 2021,
              has_poster: false,
              network: null,
              overview: "",
              monitored: true,
              released: true,
              versions: { hd: null, uhd: null },
              release: {
                type: "digital",
                searchable_from: null,
                searchable: true,
                dates: [],
              },
              episode: null,
            },
          ],
          undated: [],
        }),
      ),
      on(listRecentlyAdded, ({ response }) =>
        response(200).json({ items: [recent({})], total: 1 }),
      ),
    );
    fakeRequests([request({ title: "Severance", title_id: 3 })]);
    renderApp();
    await screen.findByText("Imports copy instead of moving");
    await screen.findByText("Dune");
    await screen.findByText("Paddington");
    await screen.findByText("Severance");

    const current = () => document.querySelector('[aria-current="true"]');
    expect(current()).toHaveTextContent("Imports copy instead of moving");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Heat");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Wanted 1"); // the right card follows the left one: its Wanted line, then its rows
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Alien");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Paddington");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Severance");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Dune");
  });

  it("has no Long Missing group to stop at: the Searching card's Wanted line takes it, and Enter opens the Library on it", async () => {
    server.use(
      on(getAttention, ({ response }) =>
        response(200).json({
          count: 0,
          severity: null,
          rows: [],
          long_missing: {
            count: 1,
            items: [
              {
                title_id: 3,
                title: "Ancient Film",
                version_id: 31,
                resolution: "hd",
                profile_key: "hd-primary",
                has_poster: false,
                wanted_since: "2026-01-01T00:00:00Z",
                last_failure: null,
              },
            ],
          },
          originals: { count: 0, items: [] },
        }),
      ),
      on(listTitles, ({ response }) =>
        response(200).json({
          items: [
            titleRow(3, "Ancient Film", "Ancient Film", {
              slots: {
                hd: {
                  version_id: 31,
                  profile: "hd-primary",
                  state: "wanted",
                  long_missing: true,
                },
                uhd: null,
              },
            }),
          ],
          next_cursor: null,
        }),
      ),
      on(listRecentlyAdded, ({ response }) =>
        response(200).json({ items: [recent({})], total: 1 }),
      ),
    );
    renderApp();
    await screen.findByText("Paddington");
    await screen.findByText("Ancient Film");

    const current = () => document.querySelector('[aria-current="true"]');
    expect(
      screen.queryByRole("region", { name: /needs attention/i }),
    ).not.toBeInTheDocument();
    expect(current()).toHaveTextContent("Wanted 1 · 1 long missing");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Ancient Film");
    await userEvent.keyboard("k");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(location.pathname).toBe("/library"));
    expect(new URLSearchParams(location.search).get("q")).toBe(
      "is:long_missing sort:wanted_since",
    );
  });

  it("shows the running search pass in the Searching card, and j runs through it", async () => {
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 4, episodes: 0, upgrades: 0 },
          pass: passOf({
            done: 1,
            total: 4,
            releases_seen: 30,
            grabbed: 2,
            current: {
              title_id: 7,
              title: "Breaking Bad",
              has_poster: false,
              resolution: "hd",
              season: 5,
            },
          }),
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [rawQueueItem(queueItem({ title: "Heat" }))],
          stalled: [],
        }),
      ),
      on(listTitles, ({ response }) =>
        response(200).json({
          items: [titleRow(4, "Alien", "Alien")],
          next_cursor: null,
        }),
      ),
      on(listRecentlyAdded, ({ response }) =>
        response(200).json({ items: [recent({})], total: 1 }),
      ),
    );
    renderApp();
    const row = (
      await screen.findByText("Searching Wanted")
    ).closest<HTMLElement>("[data-nav]")!;

    expect(row).toHaveTextContent("Searching Wanted · Breaking Bad S05 · HD");
    expect(row).toHaveTextContent("1 of 4 · 30 checked");
    expect(
      within(row).getByRole("progressbar", { name: "Search progress" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Nothing downloading")).not.toBeInTheDocument();

    // j runs down the left card (Heat), then the pass, the Wanted line and the Wanted rows.
    const current = () => document.querySelector('[aria-current="true"]');
    expect(current()).toHaveTextContent("Heat");
    await userEvent.keyboard("j");
    expect(current()).toBe(row);
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Wanted 1");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Alien");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Paddington");
  });

  const fakeLastPass = (last: ReturnType<typeof lastPassOf>) =>
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 0, episodes: 0, upgrades: 0 },
          pass: null,
          next_pass_at: null,
          last_pass: last,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
    );

  it("keeps a pass that has just finished as a row with its result, until dismissed", async () => {
    fakeLastPass(lastPassOf({ searched: 4, releases_seen: 37, grabbed: 1 }));
    renderApp();
    const row = (
      await screen.findByText(
        "Search done: 4 searched · 37 releases checked · 1 Grab",
      )
    ).closest<HTMLElement>("[data-nav]")!;

    await userEvent.click(within(row).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument();
  });

  it("drops the finished row a minute after the pass ended", async () => {
    fakeLastPass(
      lastPassOf({ finished_at: new Date(Date.now() - 59_700).toISOString() }),
    );
    renderApp();
    expect(await screen.findByText(/^Search done/)).toBeInTheDocument();
    await waitFor(
      () => expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument(),
      { timeout: 2000 },
    );
  });

  it("shows no finished row for a pass that ended long ago", async () => {
    fakeLastPass(
      lastPassOf({
        finished_at: new Date(Date.now() - 5 * 60_000).toISOString(),
      }),
    );
    renderApp();
    await screen.findByText(/^nothing downloading$/i);
    expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument();
  });

  it("has no search row when no pass runs", async () => {
    renderApp();
    await screen.findByText(/^nothing downloading$/i);

    expect(screen.queryByText(/^Searching /)).not.toBeInTheDocument();
  });
});
