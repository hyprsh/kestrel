import { goTo } from "../test/goTo";
import { on } from "../test/v2";
import { getSearchStatus } from "@contract/acquire.ts";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import type { getActivity } from "@contract/system.ts";
import type { Reply } from "@contract/route.ts";
import { fakeLibrary, row } from "../test/library";
import { fakeQueue, queueItem } from "../test/queue";
import { passOf } from "../test/search";
import { server } from "../test/server";

type ActivitySnapshot = Reply<typeof getActivity>;

function renderApp() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(<App client={client} />);
  return client;
}

/** Renders the app and puts an `activity` frame in its cache, as the stream does. */
async function withActivity(snapshot: Partial<ActivitySnapshot>) {
  const client = renderApp();
  await screen.findByRole("button", { name: "Activity" });
  await frame(client, snapshot);
  return client;
}

/** Another `activity` frame. The cache tells its readers on a zero timeout, so that runs too. */
async function frame(client: QueryClient, snapshot: Partial<ActivitySnapshot>) {
  await act(async () => {
    client.setQueryData(["activity"], {
      running: [],
      passes: [],
      adoption: null,
      ...snapshot,
    });
    await vi.advanceTimersByTimeAsync(0);
  });
}

// What runs shows in the top bar on a desktop.
const topBar = () =>
  within(screen.getByRole("navigation", { name: "Screens" }));

describe("the top bar", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("shows a loop once it has run for a second, and nothing before", async () => {
    await withActivity({ running: ["downloads"] });

    expect(
      topBar().queryByRole("button", { name: /Polling/ }),
    ).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1000));
    expect(
      topBar().getByRole("button", { name: "Polling…" }),
    ).toBeInTheDocument();
  });

  it("counts the second from when the pass started, not from when the frame came", async () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    await withActivity({
      running: ["downloads", "rss"],
      passes: [
        { name: "downloads", started_at: ago(1500) },
        { name: "rss", started_at: ago(600) },
      ],
    });

    expect(
      topBar().getByRole("button", { name: "Polling…" }),
    ).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(400));
    expect(
      topBar().getByRole("button", { name: "2 running" }),
    ).toBeInTheDocument();
  });

  it("never shows a pass that ends within the second", async () => {
    const client = await withActivity({ running: ["downloads"] });
    act(() => vi.advanceTimersByTime(500));
    await frame(client, { running: [] });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      topBar().queryByRole("button", { name: /Polling/ }),
    ).not.toBeInTheDocument();
  });

  it("counts the work when several things run at once", async () => {
    await withActivity({ running: ["downloads", "refresh"] });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      topBar().getByRole("button", { name: "2 running" }),
    ).toBeInTheDocument();
  });

  it("shows the search pass's progress", async () => {
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 40, episodes: 0, upgrades: 0 },
          pass: passOf({ done: 15, total: 40 }),
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
    );
    await withActivity({ running: ["search"] });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      await topBar().findByRole("button", { name: "Searching 15/40" }),
    ).toBeInTheDocument();
  });

  it("adds the Releases checked to the search pass, and what is searched now to the tooltip", async () => {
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
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 4, episodes: 0, upgrades: 0 },
          pass: passOf({ done: 1, total: 4, releases_seen: 12, current }),
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
    );
    await withActivity({ running: ["search"] });
    act(() => vi.advanceTimersByTime(1000));

    const button = await topBar().findByRole("button", {
      name: "Searching 1/4 · 12 releases",
    });
    expect(button).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Now: Breaking Bad · S05E11 · HD · 14\u00a0releases\u00a0so\u00a0far",
      ),
    );
  });

  it("shows an Adoption scan with its progress", async () => {
    await withActivity({
      adoption: { state: "scanning", done: 120, total: 450, current: null },
    });
    act(() => vi.advanceTimersByTime(1000));

    expect(
      topBar().getByRole("button", {
        name: "Scanning for files to adopt 120/450",
      }),
    ).toBeInTheDocument();
  });
});

describe("Running now", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const runningNow = () =>
    within(screen.getByRole("region", { name: /^Running now/ }));

  it("opens from the rail and lists everything running by a readable name", async () => {
    await withActivity({ running: ["downloads", "trash"] });
    act(() => vi.advanceTimersByTime(1000));

    await user().click(topBar().getByRole("button", { name: "2 running" }));

    expect(
      await screen.findByRole("complementary", { name: "Health" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/health/jobs");
    // The jobs unfold, though Health rendered before the address changed.
    expect(
      await screen.findByRole("list", { name: "Background jobs" }),
    ).toBeInTheDocument();
    expect(
      runningNow()
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Polling the download client", "Updating the TRaSH snapshot"]);
  });

  it('shows the search pass as a compact row: what it is on, the releases checked, a Progress and "1 of 4"', async () => {
    const current = {
      title_id: 7,
      title: "Breaking Bad",
      has_poster: false,
      resolution: "uhd" as const,
      season: 5,
      episode: 11,
      episodes: 1,
      releases: 14,
    };
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 4, episodes: 0, upgrades: 0 },
          pass: passOf({ done: 1, total: 4, releases_seen: 37, current }),
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
    );
    await withActivity({ running: ["search"] });
    act(() => vi.advanceTimersByTime(1000));

    await user().click(topBar().getByRole("button", { name: /^Searching/ }));

    const row = runningNow().getByRole("listitem");
    expect(row).toHaveTextContent(
      "Searching for Wanted and Upgrades · 37 releases checked · now Breaking Bad · S05E11 · 4K · 14 releases so far",
    );
    expect(
      within(row).getByRole("progressbar", {
        name: "Searching for Wanted and Upgrades progress",
      }),
    ).toHaveAttribute("aria-valuenow", "1");
    expect(row).toHaveTextContent("1 of 4");
  });

  it("leads from an Adoption scan to the Adoption screen", async () => {
    await withActivity({
      adoption: { state: "scanning", done: 120, total: 450, current: null },
    });
    act(() => vi.advanceTimersByTime(1000));
    await user().click(
      topBar().getByRole("button", { name: /Scanning for files to adopt/ }),
    );

    expect(runningNow().getByRole("listitem")).toHaveTextContent(
      "Scanning for files to adopt120 of 450",
    );
    expect(
      runningNow().getByRole("progressbar", {
        name: "Scanning for files to adopt progress",
      }),
    ).toBeInTheDocument();
    await user().click(
      runningNow().getByRole("button", { name: "Scanning for files to adopt" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Adopt existing library" }),
    ).toBeInTheDocument();
  });

  it("leads from an Import to the Titles it is importing", async () => {
    fakeLibrary([row(5, "Paddington", "Paddington")]);
    fakeQueue([
      queueItem({ grab_id: 1, title_id: 5, phase: "importing" }),
      queueItem({
        grab_id: 2,
        title_id: 6,
        title: "Heat",
        phase: "downloading",
      }),
    ]);
    await withActivity({ running: ["import"] });
    act(() => vi.advanceTimersByTime(1000));
    await user().click(topBar().getByRole("button", { name: "Importing…" }));

    expect(runningNow().getByRole("listitem")).toHaveTextContent(
      "Importing finished Grabs · Paddington",
    );
    await user().click(
      runningNow().getByRole("button", { name: "Paddington" }),
    );
    expect(
      await screen.findByRole("region", { name: /paddington/i }),
    ).toBeInTheDocument();
  });

  it("has no Running now section while nothing is running", async () => {
    await withActivity({});
    await goTo("Health");
    await screen.findByRole("region", { name: /^Checks/ });

    expect(
      screen.queryByRole("region", { name: /^Running now/ }),
    ).not.toBeInTheDocument();
  });
});
