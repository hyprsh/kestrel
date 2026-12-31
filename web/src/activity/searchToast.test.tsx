import { getSearchStatus } from "@contract/acquire.ts";
import { on } from "../test/v2";
import { searchAllWanted } from "@contract/acquire.ts";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "bun:test";
import { App } from "../App";
import { lastPassOf, passOf } from "../test/search";
import { server } from "../test/server";
import { findToast, toastRegion } from "../test/toasts";
import { listJobs, runJob } from "@contract/system.ts";
import type { Job } from "../api/jobs";

const searchJob: Job = {
  name: "search",
  status: "idle",
  disabled_by: null,
  runnable: true,
  last_run: null,
  recent_runs: [],
  next_at: null,
  schedule: { every_ms: 5 * 60_000, busy_every_ms: null, runs_every_ms: null },
  progress: null,
  outcome: null,
};

const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

/** What the `search` frames of the stream would do to the cache. */
const frame = (over: Record<string, unknown>) =>
  act(async () => {
    server.use(
      on(getSearchStatus, ({ response }) =>
        response(200).json({
          due: { versions: 12, episodes: 0, upgrades: 0 },
          pass: null,
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
          ...over,
        }),
      ),
    );
    await client.invalidateQueries({ queryKey: ["search"] });
  });

async function openHealth(jobs: Job[] = [searchJob]) {
  server.use(
    on(listJobs, ({ response }) => response(200).json({ items: jobs })),
  );
  history.replaceState(null, "", "/health/jobs");
  render(<App client={client} />);
  const section = await screen.findByRole("region", {
    name: /^Background jobs/,
  });
  await within(section).findAllByRole("listitem");
  return section;
}

const searchAll = () =>
  screen.findByRole("button", { name: "Search All Wanted" });
const toast = async () => within(await toastRegion());

beforeEach(() => {
  client.clear();
  history.replaceState(null, "", "/");
  server.use(
    on(searchAllWanted, ({ response }) => response(202).json({ versions: 12 })),
  );
});

describe("the search Toast", () => {
  it("shows one Toast for a search started here, follows the pass in place and ends with a summary", async () => {
    await frame({});
    await openHealth();
    await userEvent.click(await searchAll());
    expect(
      await findToast("12 Wanted Versions queued for a search"),
    ).toBeInTheDocument();

    await frame({
      pass: passOf({ done: 3, total: 12, releases_seen: 418, grabbed: 1 }),
    });
    expect(
      await findToast(
        "Searching 3 of 12 Wanted · 418 releases checked · 1 Grab",
      ),
    ).toBeInTheDocument();
    expect(
      (await toast()).getAllByRole("progressbar", { name: "Search progress" })
        .length,
    ).toBeGreaterThan(0);
    expect(
      (await toast()).getByRole("button", { name: "Watch on Activity" }),
    ).toBeInTheDocument();

    await frame({
      pass: passOf({
        done: 6,
        total: 12,
        releases_seen: 500,
        grabbed: 2,
        current: {
          title_id: 7,
          title: "Breaking Bad",
          has_poster: false,
          resolution: "hd",
          season: 5,
          episode: 11,
          episodes: 1,
          releases: 14,
        },
      }),
    });
    expect(
      await findToast(
        "Searching 6 of 12 Wanted · 500 releases checked · 2 Grabs",
      ),
    ).toBeInTheDocument();
    expect(
      await findToast("Now: Breaking Bad · S05E11 · HD · 14 releases so far"),
    ).toBeInTheDocument();
    expect((await toast()).queryAllByText(/^Searching \d+ of/)).toHaveLength(1);

    await frame({
      last_pass: lastPassOf({ searched: 12, grabbed: 2, releases_seen: 418 }),
    });
    expect(
      await findToast(
        "Search done: 12 searched · 418 releases checked · 2 Grabs",
      ),
    ).toBeInTheDocument();
    await waitFor(async () =>
      expect(
        (await toast()).queryByText(/^Searching \d+ of/),
      ).not.toBeInTheDocument(),
    );
  });

  it("has an action that opens Activity, where the running search shows", async () => {
    await frame({});
    await openHealth();
    await userEvent.click(await searchAll());
    await frame({ pass: passOf({ done: 3, total: 12 }) });
    await userEvent.click(
      (await toast()).getByRole("button", { name: "Watch on Activity" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Activity" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/activity");
  });

  it("is the same Toast for Run now on the Search job", async () => {
    await frame({});
    server.use(on(runJob, ({ response }) => response(204).empty()));
    await openHealth();
    await userEvent.click(
      screen.getByRole("button", { name: "Run Search pass now" }),
    );
    expect(await findToast("Search started")).toBeInTheDocument();

    await frame({ pass: passOf({ done: 1, total: 4 }) });
    expect(await findToast(/^Searching 1 of 4 Wanted/)).toBeInTheDocument();
  });

  it("shows an error Toast when the pass failed", async () => {
    await frame({});
    await openHealth([
      {
        ...searchJob,
        last_run: {
          started_at: new Date().toISOString(),
          finished_at: new Date(Date.now() + 1000).toISOString(),
          duration_ms: 10,
          error: "the indexer is down",
        },
      },
    ]);
    await userEvent.click(await searchAll());
    await frame({ pass: passOf() });
    await frame({ last_pass: lastPassOf() });

    expect(
      await findToast("Search failed: the indexer is down"),
    ).toBeInTheDocument();
  });

  it("shows no Toast for a pass the loop starts on its own", async () => {
    await frame({});
    await openHealth();
    await frame({ pass: passOf({ done: 3, total: 12 }) });
    await frame({ last_pass: lastPassOf() });

    await screen.findByText(/Last pass/);
    expect(screen.queryByText(/^Searching \d+ of/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Search done/)).not.toBeInTheDocument();
  });
});
