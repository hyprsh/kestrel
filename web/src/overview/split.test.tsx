import { getSearchStatus } from "@contract/acquire.ts";
import { on } from "../test/v2";
import { searchVersion } from "@contract/acquire.ts";
import { versionNumber } from "../test/grabs";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row, type FixtureRow } from "../test/library";
import { fakeQueue, queueItem } from "../test/queue";
import { passOf } from "../test/search";
import { server } from "../test/server";
import { findToast } from "../test/toasts";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString();

/** A Title with a Wanted HD Version, Wanted for `days`; `long` makes it Long Missing. */
const wanted = (
  id: number,
  title: string,
  days: number,
  over: Partial<FixtureRow> = {},
  long = false,
): FixtureRow =>
  row(id, title, title, {
    wanted_since: daysAgo(days),
    slots: {
      hd: {
        version_id: id * 10 + 1,
        profile: "hd-primary",
        state: "wanted",
        long_missing: long,
      },
      uhd: null,
    },
    ...over,
  });

const status = (over: Record<string, unknown> = {}) =>
  server.use(
    on(getSearchStatus, ({ response }) =>
      response(200).json({
        due: { versions: 0, episodes: 0, upgrades: 0 },
        pass: null,
        next_pass_at: null,
        last_pass: null,
        upgrades_per_pass: 5,
        indexers: [],
        ...over,
      }),
    ),
  );

describe("Happening now, split in two cards", () => {
  it("shows Downloading and Searching side by side in one grid", async () => {
    renderApp();
    const left = await screen.findByRole("region", { name: "Downloading" });
    const right = screen.getByRole("region", { name: "Searching" });

    expect(left.parentElement).toBe(right.parentElement);
  });

  it("says so in each card when there is nothing", async () => {
    renderApp();

    expect(
      await within(
        await screen.findByRole("region", { name: "Downloading" }),
      ).findByText("Nothing downloading"),
    ).toBeInTheDocument();
    expect(
      await within(
        screen.getByRole("region", { name: "Searching" }),
      ).findByText("Nothing Wanted"),
    ).toBeInTheDocument();
  });

  it("adds the speed of the Grabs up in the Downloading header", async () => {
    fakeQueue([
      queueItem({ grab_id: 1, bytes_per_second: 20_000_000 }),
      queueItem({ grab_id: 2, bytes_per_second: 8_000_000 }),
    ]);
    renderApp();

    const left = await screen.findByRole("region", { name: "Downloading" });
    await within(left).findAllByRole("listitem");
    expect(left).toHaveTextContent("28 MB/s");
  });

  it("shows the time to the next pass in the Searching header", async () => {
    status({ next_pass_at: new Date(Date.now() + 54 * 60_000).toISOString() });
    renderApp();

    expect(
      await within(
        await screen.findByRole("region", { name: "Searching" }),
      ).findByText("next pass in 54 min"),
    ).toBeInTheDocument();
  });

  it("lists the Wanted Versions, Long Missing first, then the longest Wanted, at most five, with why each is still missing, all in grey", async () => {
    fakeLibrary([
      wanted(1, "Newest", 1),
      wanted(2, "Older", 20),
      wanted(3, "Ancient", 100, {}, true),
      wanted(4, "Middle", 5),
      wanted(5, "Fresh", 0),
      wanted(6, "Oldest Long", 200, {}, true),
      row(7, "Filled", "Filled", {
        slots: {
          hd: {
            version_id: 71,
            profile: "hd-primary",
            state: "filled",
            long_missing: false,
          },
          uhd: null,
        },
        wanted_since: null,
      }),
    ]);
    renderApp();

    const card = await screen.findByRole("region", { name: "Searching" });
    const rows = await within(card).findAllByRole("listitem");
    expect(
      within(card).getByRole("button", { name: "Wanted 6 · 2 long missing" }),
    ).toBeInTheDocument();
    expect(rows.map((r) => r.querySelector("b")?.textContent)).toEqual([
      "Oldest Long",
      "Ancient",
      "Older",
      "Middle",
      "Newest",
    ]);
    // A Long Missing row reads like any other: no red line, and a neutral chip that names the state only in its tooltip.
    expect(rows[0]).toHaveTextContent("Wanted 200 days");
    expect(rows[0]).not.toHaveTextContent("Long Missing");
    expect(
      within(rows[0] as HTMLElement).getByRole("img", {
        name: "HD: Long Missing",
      }),
    ).toHaveAttribute("data-state", "none");
    expect(rows[1]).toHaveTextContent("Wanted 100 days");
    expect(rows[2]).toHaveTextContent("Wanted 20 days");
    expect(rows[4]).toHaveTextContent("Wanted 1 day");
  });

  it("names the Slot and the Wanted episodes of a Series", async () => {
    fakeLibrary([
      wanted(1, "Breaking Bad", 3, {
        kind: "series",
        wanted_episodes: { wanted: 3, long_missing: 0, seasons: [4] },
        slots: {
          hd: null,
          uhd: {
            version_id: 11,
            profile: "4k-primary",
            state: "wanted",
            long_missing: false,
          },
        },
      }),
    ]);
    renderApp();

    const [item] = await within(
      await screen.findByRole("region", { name: "Searching" }),
    ).findAllByRole("listitem");
    expect(item).toHaveTextContent("Breaking Bad 3 episodes");
    expect(
      within(item as HTMLElement).getByRole("img", { name: "4K: Wanted" }),
    ).toBeInTheDocument();
  });

  it("lets a long Title name truncate on a phone and keeps the count of Wanted episodes whole", async () => {
    fakeLibrary([
      wanted(1, "Frozen Inheritance of the Velvet Mirror at Dawn", 3, {
        kind: "series",
        wanted_episodes: { wanted: 46, long_missing: 0, seasons: [4] },
      }),
    ]);
    renderApp();

    const [item] = await within(
      await screen.findByRole("region", { name: "Searching" }),
    ).findAllByRole("listitem");
    // The Title and the count are separate elements, so the Title can truncate while the count stays whole.
    const count = within(item as HTMLElement).getByText("46 episodes");
    const name = within(item as HTMLElement).getByText(
      "Frozen Inheritance of the Velvet Mirror at Dawn",
    );
    expect(name).not.toContainElement(count);
    expect(count.parentElement).toBe(name.parentElement);
    expect(count.textContent).toBe("46 episodes");
  });

  it("searches the Version at once from the Search button, and says so in a Toast", async () => {
    fakeLibrary([wanted(1, "Paddington 2", 3)]);
    const sent: string[] = [];
    server.use(
      on(
        searchVersion,
        ({ params, response }) => (
          sent.push(String(versionNumber(params))),
          response(202).json({ search_id: "search-1" })
        ),
      ),
    );
    renderApp();

    await userEvent.click(
      await screen.findByRole("button", { name: "Search Paddington 2" }),
    );

    await waitFor(() => expect(sent).toEqual(["11"]));
    expect(
      await findToast("Search started for Paddington 2"),
    ).toBeInTheDocument();
  });

  it("opens the Title from a Wanted row", async () => {
    fakeLibrary([wanted(1, "Paddington 2", 3)]);
    renderApp();

    const card = await screen.findByRole("region", { name: "Searching" });
    await userEvent.click(
      await within(card).findByRole("button", { name: /^Paddington 2/ }),
    );
    expect(
      await screen.findByRole("region", { name: /paddington 2/i }),
    ).toBeInTheDocument();
  });

  it('"All Wanted" in the header goes to the Library on is:wanted', async () => {
    renderApp();

    await userEvent.click(
      await within(
        await screen.findByRole("region", { name: "Searching" }),
      ).findByRole("button", { name: "Open All Wanted" }),
    );
    expect(location.pathname + location.search).toBe("/library?q=is%3Awanted");
  });

  it("opens the Library on its Long Missing filter, longest Wanted first, from the Wanted line, with nothing to expand", async () => {
    fakeLibrary([wanted(1, "Newest", 1), wanted(3, "Ancient", 100, {}, true)]);
    renderApp();

    const card = await screen.findByRole("region", { name: "Searching" });
    const line = await within(card).findByRole("button", {
      name: "Wanted 2 · 1 long missing",
    });
    expect(line).not.toHaveAttribute("aria-expanded");
    await userEvent.click(line);

    expect(location.pathname).toBe("/library");
    expect(new URLSearchParams(location.search).get("q")).toBe(
      "is:long_missing sort:wanted_since",
    );
    expect(
      await screen.findByRole("combobox", { name: "Filter the Library" }),
    ).toHaveValue("is:long_missing sort:wanted_since");
  });

  it("leaves the Long Missing part out of the Wanted line when there is none, and opens every Wanted one", async () => {
    fakeLibrary([wanted(1, "Newest", 1)]);
    renderApp();

    const card = await screen.findByRole("region", { name: "Searching" });
    await userEvent.click(
      await within(card).findByRole("button", { name: "Wanted 1" }),
    );
    expect(location.pathname + location.search).toBe("/library?q=is%3Awanted");
  });

  it("shows the running pass above the Wanted list, with the Wanted count", async () => {
    fakeLibrary([wanted(1, "Paddington 2", 3)]);
    status({
      pass: passOf({
        done: 1,
        total: 4,
        releases_seen: 37,
        current: {
          title_id: 7,
          title: "Breaking Bad",
          has_poster: false,
          resolution: "uhd",
          season: 5,
        },
      }),
    });
    renderApp();

    const card = await screen.findByRole("region", { name: "Searching" });
    const pass = (await within(card).findByText("Searching Wanted")).closest(
      "li",
    )!;
    expect(pass).toHaveTextContent("Searching Wanted · Breaking Bad S05 · 4K");
    expect(pass).toHaveTextContent("1 of 4 · 37 checked");
    expect(await within(card).findByText("Paddington 2")).toBeInTheDocument();
    expect(card).not.toHaveTextContent("next pass");
  });
});
