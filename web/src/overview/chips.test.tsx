import { getSearchStatus } from "@contract/acquire.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import type { SearchStatus } from "../api/search";
import { passOf } from "../test/search";
import { server } from "../test/server";
import { getAttention, getSystemStatus } from "@contract/health.ts";
import { on } from "../test/v2";
import type { SystemStatus as Status } from "../api/attention";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
const url = () => location.pathname + location.search;

const idle = {
  search_used: 0,
  search_max: null,
  grab_used: null,
  grab_max: null,
  search_paused_until: null,
  grabs_paused: false,
  grabs_paused_until: null,
  since: null,
  median_ms: null,
};
const GB = 2 ** 30;
const status = (over: Partial<Status> = {}): Status => ({
  version: "dev",
  started_at: "2026-10-01T08:00:00Z",
  services: [],
  download_client: {
    state: "ok",
    name: "SABnzbd",
    instance_id: 3,
    message: null,
    since: null,
  },
  indexers: [
    {
      instance_id: 11,
      name: "Alpha",
      state: "ok",
      message: null,
      ...idle,
      search_used: 30,
      search_max: 100,
    },
    {
      instance_id: 12,
      name: "Beta",
      state: "ok",
      message: null,
      ...idle,
      search_used: 10,
      search_max: 50,
    },
    {
      instance_id: 13,
      name: "Gamma",
      state: "disabled",
      message: null,
      ...idle,
    },
  ],
  disks: [
    {
      path: "/media",
      free_bytes: 800 * GB,
      total_bytes: 1024 * GB,
      low_free_bytes: 50 * GB,
      filesystem: null,
    },
  ],
  database: {
    size_bytes: 0,
    backups: 0,
    last_backup_at: null,
    last_backup_bytes: null,
  },
  clock: {
    state: "unknown",
    offset_seconds: null,
    source: null,
    checked_at: null,
  },
  update: null,
  trash: {
    commit: "abc1234def",
    committed_at: new Date().toISOString(),
    checked_at: null,
    auto_update: true,
  },
  grabs_paused: false,
  ...over,
});
const fakeStatus = (s: Status) =>
  server.use(on(getSystemStatus, ({ response }) => response(200).json(s)));

const searchStatus = (over: Partial<SearchStatus> = {}): SearchStatus => ({
  due: { versions: 0, episodes: 0, upgrades: 0 },
  pass: null,
  next_pass_at: null,
  last_pass: null,
  upgrades_per_pass: 5,
  indexers: [],
  ...over,
});
const fakeSearch = (s: SearchStatus) =>
  server.use(on(getSearchStatus, ({ response }) => response(200).json(s)));

const row = (id: string, severity: "blocking" | "warning") => ({
  id,
  severity,
  kind: "exdev",
  subject: {
    title_id: null,
    version_id: null,
    grab_id: null,
    plugin_instance_id: null,
  },
  message: `Row ${id}`,
  since: "2026-10-18T09:30:00Z",
  count: 1,
  actions: [],
});
const fakeAttention = (rows: ReturnType<typeof row>[]) =>
  server.use(
    on(getAttention, ({ response }) =>
      response(200).json({
        count: rows.length,
        severity: rows[0]?.severity ?? "warning",
        rows,
        long_missing: { count: 0, items: [] },
        originals: { count: 0, items: [] },
      }),
    ),
  );

// A low disk and a busy search, which the status pills used to show: neither shows on the Overview now.
const lowDiskAndBusySearch = () => {
  fakeStatus(
    status({
      disks: [
        {
          path: "/media",
          free_bytes: 6 * GB,
          total_bytes: 100 * GB,
          low_free_bytes: 50 * GB,
          filesystem: null,
        },
      ],
    }),
  );
  fakeSearch(
    searchStatus({
      due: { versions: 12, episodes: 0, upgrades: 0 },
      pass: passOf({ done: 3, total: 12 }),
      next_pass_at: new Date(Date.now() + 14 * 60_000 + 5000).toISOString(),
    }),
  );
};

beforeEach(() => history.replaceState(null, "", "/"));

/** The desktop's top bar, whose More menu holds Health. */
const bar = () => screen.findByRole("navigation", { name: "Screens" });

/** Health's item in the More menu, whose description says how it stands. */
async function healthItem() {
  await userEvent.click(
    within(await bar()).getByRole("button", { name: /^More/ }),
  );
  return within(await screen.findByRole("menu", { name: "More" })).findByRole(
    "menuitem",
    { name: "Health" },
  );
}

describe("the Overview on a desktop", () => {
  it("has no status pills: Health is under More, and the search, indexers and low disk are not repeated", async () => {
    lowDiskAndBusySearch();
    fakeAttention([]);
    renderApp();

    await waitFor(async () =>
      expect(await healthItem()).toHaveAccessibleDescription("All checks OK"),
    );
    await userEvent.keyboard("{Escape}");
    expect(
      screen.queryByRole("group", { name: "Status" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Wanted waiting|Nothing waiting/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: /Searching/ }),
    ).not.toBeInTheDocument(); // the Searching card of Happening now is a region, not a pill
    expect(
      screen.queryByRole("button", { name: /indexers?\b/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /full$/ }),
    ).not.toBeInTheDocument();
  });

  it("counts Needs attention rows by severity on the More button, and links to Health", async () => {
    fakeStatus(status());
    fakeAttention([row("health-1", "blocking"), row("health-2", "warning")]);
    renderApp();

    await within(await bar()).findByRole("button", {
      name: "More, 1 Blocking, 1 Warning",
    });
    await userEvent.click(await healthItem());
    expect(url()).toBe("/health");
  });

  it("counts only health issues, not other Needs attention rows such as a Stuck download", async () => {
    fakeStatus(status());
    fakeAttention([
      row("health-1", "warning"),
      row("stuck-7", "warning"),
      row("silo-silent-3", "warning"),
      row("stalled-exdev", "warning"),
    ]);
    renderApp();

    expect(
      await within(await bar()).findByRole("button", {
        name: "More, 1 Warning",
      }),
    ).toBeInTheDocument();
  });

  it("says all checks are OK when nothing needs attention", async () => {
    fakeStatus(status());
    fakeAttention([]);
    renderApp();

    await waitFor(async () =>
      expect(await healthItem()).toHaveAccessibleDescription("All checks OK"),
    );
  });
});

describe("Home on a phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("has no status chips or Health button on a phone", async () => {
    lowDiskAndBusySearch();
    fakeAttention([]);
    renderApp();

    await screen.findByRole("heading", { level: 1, name: "Home" });
    expect(
      screen.queryByRole("button", { name: /^Health/ }),
    ).not.toBeInTheDocument(); // Health is under More
    expect(
      screen.queryByRole("group", { name: "Status" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Wanted waiting|Nothing waiting/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /indexers?\b/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /full$/ }),
    ).not.toBeInTheDocument();
  });
});
