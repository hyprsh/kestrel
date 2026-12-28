import { rawQueueItem, type QueueItem } from "../test/queue";
import { on } from "../test/v2";
import { searchAllWanted, listQueue } from "@contract/acquire.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row, type FixtureRow } from "../test/library";
import { server } from "../test/server";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type Slots = FixtureRow["slots"];
const hd = (state: "wanted" | "filled", long = false): Slots => ({
  hd: { version_id: 1, profile: "hd-primary", state, long_missing: long },
  uhd: null,
});

const rows = () => [
  row(1, "Filled Film", "Filled Film", {
    slots: hd("filled"),
    wanted_since: null,
  }),
  row(2, "Recent Film", "Recent Film", {
    slots: hd("wanted"),
    wanted_since: "2026-10-10T00:00:00Z",
  }),
  row(3, "Ancient Film", "Ancient Film", {
    slots: hd("wanted", true),
    wanted_since: "2026-01-01T00:00:00Z",
  }),
];

async function openLibrary() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  return screen.findByRole("listbox", { name: /library/i });
}

const names = (list: HTMLElement) =>
  within(list)
    .getAllByRole("option")
    .map((o) => o.querySelector("[data-title]")?.textContent);

const filter = () =>
  screen.getByRole("combobox", { name: "Filter the Library" });

/** A Grab in the queue for a Title's Version, `pct` per cent downloaded. */
const grab = (titleId: number, slot: "hd" | "uhd", pct: number): QueueItem => ({
  grab_id: titleId * 100,
  bytes_per_second: 0,
  title_id: titleId,
  has_poster: false,
  version_id: titleId * 10,
  title: "",
  year: null,
  kind: "movie",
  slot,
  episodes: [],
  episode_ids: [],
  release_name: "Some.Film.2014.1080p-GRP",
  indexer: "Fake",
  size: 100,
  score: 0,
  phase: "downloading",
  phase_since: "2026-10-17T12:00:00Z",
  grabbed_at: "2026-10-17T12:00:00Z",
  bytes_total: 100,
  bytes_left: 100 - pct,
  eta: null,
  is_upgrade: false,
  score_delta: null,
  stuck: null,
});

/** A Status row of the Filter menu, which is opened first when it is closed. */
async function status(name: string) {
  if (!screen.queryByRole("menuitemradio", { name }))
    await userEvent.click(screen.getByRole("button", { name: /^Filter/ }));
  return screen.getByRole("menuitemradio", { name });
}

describe("the Library filter, typed", () => {
  it("narrows to Wanted, then Long Missing, typed or from the Status rows of the Filter menu, which count each state and keep the filter", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    expect(await status("All")).toHaveAttribute("aria-checked", "true");
    expect(await status("All")).toHaveTextContent(/^All3$/);
    expect(await status("Wanted")).toHaveTextContent(/^Wanted2$/);
    expect(await status("Long Missing")).toHaveTextContent(/^Long Missing1$/);
    expect(await status("Not monitored")).toHaveTextContent(/^Not monitored0$/);
    await userEvent.keyboard("{Escape}");

    await userEvent.type(filter(), "pad is:wanted ");
    expect(await status("Wanted")).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("button", { name: "Filter · 1" }),
    ).toBeInTheDocument(); // an active status counts
    await userEvent.keyboard("{Escape}");
    await userEvent.clear(filter());
    await userEvent.type(filter(), "is:wanted ");
    expect(within(list).getAllByRole("option")).toHaveLength(2);
    expect(
      within(list).queryByRole("option", { name: /filled film/i }),
    ).not.toBeInTheDocument();

    await userEvent.type(filter(), "is:long_missing ");
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(
      screen.queryByRole("menuitemradio", { checked: true }),
    ).not.toBeInTheDocument(); // two is: terms are no one status
    await userEvent.keyboard("{Escape}");

    await userEvent.click(await status("Long Missing"));
    expect(filter()).toHaveValue("is:long_missing");
    expect(
      within(list).getByRole("option", { name: /ancient film/i }),
    ).toBeInTheDocument();
    expect(new URLSearchParams(location.search).get("q")).toBe(
      "is:long_missing",
    );

    await userEvent.click(await status("All"));
    expect(filter()).toHaveValue("");
    expect(within(list).getAllByRole("option")).toHaveLength(3);
  });

  it("keeps the other terms when a status changes, and counts by them", async () => {
    fakeLibrary([
      ...rows(),
      row(4, "Some Series", "Some Series", {
        kind: "series",
        slots: hd("wanted"),
        wanted_since: "2026-10-10T00:00:00Z",
      }),
    ]);
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    await userEvent.type(filter(), "kind:movie");
    expect(await status("Wanted")).toHaveTextContent(/^Wanted2$/);
    await userEvent.click(await status("Wanted"));
    expect(filter()).toHaveValue("kind:movie is:wanted");
    expect(names(list)).toEqual(["Recent Film", "Ancient Film"]);
  });

  it("counts a Title with a Grab on its way as Downloading", async () => {
    fakeLibrary(rows());
    server.use(
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [rawQueueItem(grab(2, "hd", 40))],
          stalled: [],
        }),
      ),
    );
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    expect(await status("Downloading")).toHaveTextContent(/^Downloading1$/);
    await userEvent.click(await status("Downloading"));
    expect(names(list)).toEqual(["Recent Film"]);
    const recent = within(list).getByRole("option", { name: /recent film/i });
    expect(recent).toHaveTextContent("Downloading · 40%");
    expect(
      within(recent).getByRole("button", { name: "HD: Downloading 40%" }),
    ).toBeInTheDocument();
  });

  it("sorts by Wanted since, the longest Wanted first and Titles that are not Wanted last", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    expect(names(list)[0]).toMatch(/filled film/i); // the server's order

    await userEvent.type(filter(), "sort:wanted_since");

    expect(names(list)).toEqual(["Ancient Film", "Recent Film", "Filled Film"]);
  });

  it("completes Profile names", async () => {
    fakeLibrary([
      ...rows(),
      row(4, "Big Film", "Big Film", {
        slots: {
          hd: null,
          uhd: {
            version_id: 4,
            profile: "4k-primary",
            state: "wanted",
            long_missing: false,
          },
        },
      }),
    ]);
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    const user = userEvent.setup();

    await user.type(filter(), "profile:4");
    const suggestions = await screen.findByRole("listbox", {
      name: "Suggestions",
    });
    expect(
      within(suggestions)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["4K"]);
    await user.keyboard("{Enter}");

    expect(filter()).toHaveValue("profile:4K");
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(
      within(list).getByRole("option", { name: /big film/i }),
    ).toBeInTheDocument();
  });
});

describe("Search All Wanted in the command menu", () => {
  it("posts to /wanted/search", async () => {
    fakeLibrary([]);
    let posted = 0;
    server.use(
      on(searchAllWanted, ({ response }) => {
        posted++;
        return response(202).json({ versions: 3 });
      }),
    );
    renderApp();
    await screen.findByRole("navigation");
    await userEvent.keyboard("{Control>}k{/Control}");
    const menu = await screen.findByRole("dialog", { name: /command menu/i });

    await userEvent.type(within(menu).getByRole("combobox"), "search all");
    await userEvent.click(
      await within(menu).findByRole("option", { name: /search all wanted/i }),
    );

    await waitFor(() => expect(posted).toBe(1));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("confirms how many Versions it queued in a Toast, with no link and no strip", async () => {
    fakeLibrary([]);
    server.use(
      on(searchAllWanted, ({ response }) =>
        response(202).json({ versions: 2 }),
      ),
    );
    await openLibrary();
    await userEvent.keyboard("{Control>}k{/Control}");
    const menu = await screen.findByRole("dialog", { name: /command menu/i });
    await userEvent.type(within(menu).getByRole("combobox"), "search all");
    await userEvent.click(
      await within(menu).findByRole("option", { name: /search all wanted/i }),
    );

    const toasts = await screen.findByRole("region", { name: "Notifications" });
    expect(
      await within(toasts).findByText("2 Wanted Versions queued for a search"),
    ).toBeInTheDocument();
    expect(
      within(toasts).queryByRole("button", { name: /see the search/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: /search all wanted/i }),
    ).not.toBeInTheDocument();
    expect(location.pathname).toBe("/library");
  });

  it("says in a Toast when the search could not be queued", async () => {
    fakeLibrary([]);
    server.use(
      on(searchAllWanted, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "boom",
            detail: "the indexer is down",
          },
          { status: 500 },
        ),
      ),
    );
    await openLibrary();
    await userEvent.keyboard("{Control>}k{/Control}");
    const menu = await screen.findByRole("dialog", { name: /command menu/i });
    await userEvent.type(within(menu).getByRole("combobox"), "search all");
    await userEvent.click(
      await within(menu).findByRole("option", { name: /search all wanted/i }),
    );

    const toasts = await screen.findByRole("region", { name: "Notifications" });
    expect(
      await within(toasts).findByText(
        /search all wanted failed: the indexer is down/i,
      ),
    ).toBeInTheDocument();
  });
});
