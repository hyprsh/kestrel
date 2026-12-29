import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { PlaceOpener, placeOf } from "../place";
import { Stats } from "./Stats";
import { getStats } from "@contract/stats.ts";
import { server } from "../test/server";
import { on } from "../test/v2";
import { fakeStats } from "../test/stats";
import { emptyStats, grabDays, stats, withColumns } from "../test/statsData";

const renderStats = (open: (path: string) => void = () => {}) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PlaceOpener.Provider value={open}>
        <Stats />
      </PlaceOpener.Provider>
    </QueryClientProvider>,
  );

/** The Activity filter text a path opens. */
const filterOf = (open: ReturnType<typeof vi.fn>) => {
  const place = placeOf(open.mock.lastCall![0]);
  return `${place.screen}?${place.q}`;
};

const phone = () =>
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));

afterEach(() => vi.unstubAllGlobals());

describe("the headline figures", () => {
  it("shows Library, Wanted, Grabs, Time to fill and Free space from the statistics", async () => {
    fakeStats();
    renderStats();

    const library = await screen.findByRole("group", { name: "Library" });
    expect(library).toHaveTextContent("6 Titles");
    expect(library).toHaveTextContent("440 GB · 2 Movies · 3 Series");

    const wanted = screen.getByRole("group", { name: "Wanted" });
    expect(wanted).toHaveTextContent("9");
    expect(wanted).toHaveTextContent("1 long missing");

    const grabs = screen.getByRole("group", { name: "Grabs · 30 d" });
    expect(grabs).toHaveTextContent(/\d+% imported · 1 failed/);

    const fill = screen.getByRole("group", { name: "Time to fill" });
    expect(fill).toHaveTextContent("2 h 14 min");
    expect(fill).toHaveTextContent(
      "Median, Wanted to Imported · 58 min faster",
    );

    const free = screen.getByRole("group", { name: "Free space" });
    expect(free).toHaveTextContent("1.7 TB");
    expect(free).toHaveTextContent("72% of 6 TB used · full in ~9 months");
    expect(
      within(free).getByRole("progressbar", { name: "72% of the disks used" }),
    ).toBeInTheDocument();
  });

  it("leaves out the full-in estimate and the delta when they cannot be worked out", async () => {
    fakeStats(() =>
      stats({
        storage: {
          ...stats().storage,
          months_until_full: null,
          growth_bytes_per_week: null,
        },
        time_to_fill: {
          median_seconds: 600,
          previous_median_seconds: null,
          fills: 2,
        },
      }),
    );
    renderStats();

    const free = await screen.findByRole("group", { name: "Free space" });
    expect(free).not.toHaveTextContent("full in");
    expect(
      screen.getByRole("group", { name: "Time to fill" }),
    ).toHaveTextContent(/^Time to fill10 minMedian, Wanted to Imported$/);
  });

  it("shows plain zeros and dashes on a fresh install", async () => {
    fakeStats((r) => emptyStats(r));
    renderStats();

    expect(
      await screen.findByRole("group", { name: "Library" }),
    ).toHaveTextContent(
      "0 TitlesB · 0 Movies · 0 Series".replace("B · ", "0 B · "),
    );
    expect(screen.getByRole("group", { name: "Wanted" })).toHaveTextContent(
      "0 long missing",
    );
    expect(
      screen.getByRole("group", { name: "Grabs · 30 d" }),
    ).toHaveTextContent("None finished");
    expect(
      screen.getByRole("group", { name: "Time to fill" }),
    ).toHaveTextContent("Nothing filled yet");
    expect(screen.getByRole("group", { name: "Free space" })).toHaveTextContent(
      "No Root folder to read",
    );
  });
});

describe("before the figures arrive", () => {
  it("says so when the statistics cannot be loaded", async () => {
    server.use(
      on(getStats, (({
        response,
      }: {
        response: (s: "default") => {
          json: (b: unknown, o: { status: number }) => unknown;
        };
      }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "no statistics",
          },
          { status: 500 },
        )) as never),
    );
    renderStats();
    expect(
      await screen.findByText("Could not load the statistics."),
    ).toBeInTheDocument();
  });
});

describe("the range", () => {
  it("asks for 30 days at first and refetches every chart and figure for the range chosen", async () => {
    const asked = fakeStats((range) => {
      const days = { "7d": 7, "30d": 30, "90d": 90 }[range];
      return stats({
        range,
        grabs: withColumns({
          imported: days,
          failed: 0,
          per_day: grabDays(days, Array(days).fill(1)),
        }),
      });
    });
    renderStats();

    const select = await screen.findByRole("combobox", { name: "Range" });
    expect(select).toHaveValue("30d");
    expect(
      await screen.findByRole("group", { name: "Grabs · 30 d" }),
    ).toHaveTextContent("30");
    expect(
      screen.getByRole("group", {
        name: /^Grabs per week over the last 30 days: 30 imported/,
      }),
    ).toBeInTheDocument();

    await userEvent.selectOptions(select, "Last 7 days");

    expect(
      await screen.findByRole("group", { name: "Grabs · 7 d" }),
    ).toHaveTextContent("7");
    expect(
      screen.getByRole("group", {
        name: /^Grabs per day over the last 7 days: 7 imported/,
      }),
    ).toBeInTheDocument();
    expect(asked).toEqual(["30d", "7d"]);

    await userEvent.selectOptions(select, "Last 90 days");
    await waitFor(() => expect(asked).toEqual(["30d", "7d", "90d"]));
    expect(
      await screen.findByRole("group", {
        name: /^Grabs per week over the last 90 days: 90 imported/,
      }),
    ).toBeInTheDocument();
  });

  it("offers 7, 30 and 90 days", async () => {
    fakeStats();
    renderStats();
    const select = await screen.findByRole("combobox", { name: "Range" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Last 7 days", "Last 30 days", "Last 90 days"]);
  });
});

describe("Grabs per week and per day", () => {
  it("has a legend with totals, a summary, a column and a table row per week, and a tooltip on hover", async () => {
    const s = stats();
    fakeStats(() => s);
    renderStats();

    const card = await screen.findByRole("region", { name: "Grabs per week" });
    expect(card).toHaveTextContent(`Imported${s.grabs.imported}`);
    expect(card).toHaveTextContent("Failed1");

    const chart = within(card).getByRole("group", {
      name: /^Grabs per week over the last 30 days/,
    });
    const columns = within(chart).getAllByRole("button", {
      name: /^Open [A-Z][a-z]{2} \d+ – [A-Z][a-z]{2} \d+: /,
    });
    expect(columns).toHaveLength(5);
    const busiest = within(chart).getByRole("button", {
      name: /^Open Oct 11 – Oct 17: /,
    });

    const table = within(card).getByRole("table", {
      name: /^Grabs per week over the last 30 days/,
    });
    expect(within(table).getAllByRole("row")).toHaveLength(6);

    // The tooltip is hidden from assistive technology (the column's name carries the same figures), so count its Total row.
    const totals = () =>
      within(card).queryAllByText("Total", { ignore: "th" }).length;
    const before = totals();
    await userEvent.hover(busiest);
    expect(totals()).toBe(before + 1);
  });

  it("draws the whole range as a column per week for 30 and 90 days, and per day for 7", async () => {
    fakeStats((range) => {
      const days = { "7d": 7, "30d": 30, "90d": 90 }[range];
      return stats({
        range,
        grabs: withColumns({
          imported: days,
          failed: 0,
          per_day: grabDays(days, Array(days).fill(1)),
        }),
      });
    });
    renderStats();
    const select = await screen.findByRole("combobox", { name: "Range" });
    let card = await screen.findByRole("region", { name: "Grabs per week" });
    expect(
      within(card).getAllByRole("button", { name: /^Open .*: \d+ Imported/ }),
    ).toHaveLength(5);

    await userEvent.selectOptions(select, "Last 90 days");
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Grabs per week" }),
      ).toHaveTextContent("Imported90"),
    );
    card = screen.getByRole("region", { name: "Grabs per week" });
    expect(
      within(card).getAllByRole("button", { name: /^Open .*: \d+ Imported/ }),
    ).toHaveLength(13);

    await userEvent.selectOptions(select, "Last 7 days");
    card = await screen.findByRole("region", { name: "Grabs per day" });
    expect(
      within(card).getAllByRole("button", {
        name: /^Open [A-Z][a-z]{2} \d+: 1 Imported/,
      }),
    ).toHaveLength(7);
  });

  it("shows the same tooltip for a column reached with the keyboard", async () => {
    fakeStats();
    renderStats();
    const card = await screen.findByRole("region", { name: "Grabs per week" });
    const columns = within(card).getAllByRole("button", {
      name: /^Open [A-Z][a-z]{2} \d+ – [A-Z][a-z]{2} \d+: /,
    });

    const totals = () =>
      within(card).queryAllByText("Total", { ignore: "th" }).length;
    const before = totals();
    act(() => columns[columns.length - 1].focus());
    expect(totals()).toBe(before + 1);
    await userEvent.keyboard("{ArrowLeft}");
    expect(columns[columns.length - 2]).toHaveFocus();
  });

  it("opens Activity on the week, and on the week and status from a segment", async () => {
    const open = vi.fn();
    fakeStats();
    renderStats(open);
    const card = await screen.findByRole("region", { name: "Grabs per week" });
    const oldest = within(card).getByRole("button", {
      name: /^Open Oct 2 – Oct 3: /,
    });

    await userEvent.click(oldest);
    expect(filterOf(open)).toBe("activity?from:2026-10-02 to:2026-10-03");

    const newest = within(card).getByRole("button", {
      name: /^Open Oct 25 – Oct 31: /,
    });
    await userEvent.click(newest);
    expect(filterOf(open)).toBe("activity?from:2026-10-25 to:2026-10-31");
    await userEvent.click(
      within(card).getByRole("button", {
        name: /^Open Oct 11 – Oct 17 Failed: /,
      }),
    );
    expect(filterOf(open)).toBe(
      "activity?stage:failed from:2026-10-11 to:2026-10-17",
    );
    await userEvent.click(
      within(card).getByRole("button", {
        name: /^Open Oct 25 – Oct 31 Imported: /,
      }),
    );
    expect(filterOf(open)).toBe(
      "activity?stage:done from:2026-10-25 to:2026-10-31",
    );
  });

  it("opens a single day from the 7 day chart, from the keyboard too", async () => {
    const open = vi.fn();
    fakeStats((range) =>
      stats({
        range,
        from: "2026-10-25",
        grabs: withColumns({
          imported: 7,
          failed: 0,
          per_day: grabDays(7, Array(7).fill(1)),
        }),
      }),
    );
    renderStats(open);
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Range" }),
      "Last 7 days",
    );
    const card = await screen.findByRole("region", { name: "Grabs per day" });
    const columns = within(card).getAllByRole("button", {
      name: /^Open [A-Z][a-z]{2} \d+: /,
    });
    act(() => columns[columns.length - 1].focus());

    await userEvent.keyboard("{Enter}");
    expect(filterOf(open)).toBe("activity?day:2026-10-31");
  });

  it("says what stands out per day, and leaves the sentence out when the data is thin", async () => {
    fakeStats();
    renderStats();
    const card = await screen.findByRole("region", { name: "Grabs per week" });
    expect(card).toHaveTextContent(
      /Busiest: Oct 16, 8 Grabs\. Failures cluster on altHUB\./,
    );
  });

  it("has no sentence for a quiet month", async () => {
    fakeStats(() =>
      stats({
        grabs: withColumns({
          imported: 3,
          failed: 0,
          per_day: grabDays(30, [1, 1, 1]),
        }),
        indexers: stats().indexers.map((i) => ({ ...i, failed: 0 })),
      }),
    );
    renderStats();
    const card = await screen.findByRole("region", { name: "Grabs per week" });
    expect(card).not.toHaveTextContent("Busiest");
    expect(card).not.toHaveTextContent("Failures cluster");
  });

  it("says so when no Grab finished", async () => {
    fakeStats((r) => emptyStats(r));
    renderStats();
    expect(
      await screen.findByText("No Grabs finished in this range."),
    ).toBeInTheDocument();
  });
});

describe("Indexers", () => {
  it("lists each indexer with its imported bar, Hit, Answer and Failed, and badges the best one", async () => {
    fakeStats();
    renderStats();

    const card = await screen.findByRole("region", { name: "Indexers" });
    expect(card).toHaveTextContent("Best: NZBgeek");
    const geek = within(card)
      .getByRole("button", { name: "NZBgeek" })
      .closest("tr")!;
    expect(geek).toHaveTextContent("34 imported");
    expect(geek).toHaveTextContent("81%");
    expect(geek).toHaveTextContent("0.6 s");
    const hub = within(card)
      .getByRole("button", { name: "altHUB" })
      .closest("tr")!;
    expect(hub).toHaveTextContent("9 imported");
    expect(hub).toHaveTextContent("52%");
    expect(hub).toHaveTextContent("2.4 s");
    expect(within(hub).getByRole("cell", { name: "4" })).toBeInTheDocument();
    expect(
      within(card)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Indexer", "Grabs imported", "Hit", "Answer", "Failed"]);
  });

  it("opens Activity on an indexer over the range of the Stats screen", async () => {
    const open = vi.fn();
    fakeStats();
    renderStats(open);
    const card = await screen.findByRole("region", { name: "Indexers" });

    await userEvent.click(within(card).getByRole("button", { name: "altHUB" }));
    expect(filterOf(open)).toBe(
      "activity?from:2026-10-02 to:2026-10-31 indexer:3",
    );
  });

  it("has no Best badge when none qualifies, and a dash where nothing was answered", async () => {
    fakeStats(() =>
      stats({
        best_indexer_id: null,
        indexers: [
          {
            id: 1,
            name: "Fresh",
            imported: 2,
            failed: 0,
            searches: 0,
            hit_rate: null,
            median_answer_ms: null,
          },
        ],
      }),
    );
    renderStats();
    const card = await screen.findByRole("region", { name: "Indexers" });
    expect(card).not.toHaveTextContent("Best:");
    expect(
      within(card).getByRole("button", { name: "Fresh" }).closest("tr"),
    ).toHaveTextContent("—");
    expect(card).toHaveTextContent("Hit and Answer fill in as searches run.");
  });

  it("says so with no indexer activity", async () => {
    fakeStats((r) => emptyStats(r));
    renderStats();
    expect(
      await screen.findByText(
        "No indexer was asked or grabbed from in this range.",
      ),
    ).toBeInTheDocument();
  });
});

describe("the download client", () => {
  it("shows its name, state, figures and a speed chart over the range with a summary and a table", async () => {
    fakeStats();
    renderStats();

    const card = await screen.findByRole("region", { name: "Download client" });
    expect(card).toHaveTextContent("SABnzbd");
    expect(card).toHaveTextContent("Connected · 29 MB/s now");
    expect(card).toHaveTextContent("24 MB/saverage speed");
    expect(card).toHaveTextContent("9 minmedian download");
    expect(card).toHaveTextContent("64completed");
    expect(card).toHaveTextContent("4failed in the client");
    const chart = within(card).getAllByLabelText(
      "Average speed per week, last 30 days, between 12 MB/s and 31 MB/s",
    )[0];
    expect(chart).toBeInTheDocument();
    expect(card).toHaveTextContent("Speed per week, last 30 days");
    expect(
      within(card).getByRole("button", { name: /View as Table/ }),
    ).toBeInTheDocument();
  });

  it("names the range and has a column per day for 7 days", async () => {
    const day = (i: number) =>
      new Date(Date.UTC(2026, 9, 25 + i)).toISOString().slice(0, 10);
    fakeStats((range) =>
      stats({
        range,
        download_client: {
          ...stats().download_client,
          speed_per_day: Array.from({ length: 7 }, (_, i) => ({
            day: day(i),
            to: day(i),
            bytes_per_second: (10 + i) * 1_000_000,
          })),
        },
      }),
    );
    renderStats();
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Range" }),
      "Last 7 days",
    );
    const card = await screen.findByText("Speed per day, last 7 days");
    expect(
      within(card.closest("section")!).getAllByLabelText(
        "Average speed per day, last 7 days, between 10 MB/s and 16 MB/s",
      )[0],
    ).toBeInTheDocument();
  });

  it("says when no client is enabled", async () => {
    fakeStats((r) => emptyStats(r));
    renderStats();
    const card = await screen.findByRole("region", { name: "Download client" });
    expect(card).toHaveTextContent("No download client is enabled.");
  });

  it("shows a client that cannot be reached as not connecting", async () => {
    fakeStats(() =>
      stats({
        download_client: { ...stats().download_client, state: "failing" },
      }),
    );
    renderStats();
    expect(await screen.findByText("Not connecting")).toBeInTheDocument();
  });
});

describe("Library quality, Storage, release groups and Requests", () => {
  it("draws one bar per Slot with its shares, a legend and a table", async () => {
    fakeStats();
    renderStats();

    const card = await screen.findByRole("region", { name: "Library quality" });
    expect(card).toHaveTextContent("HD");
    expect(card).toHaveTextContent("100 files");
    expect(
      within(card).getByRole("group", {
        name: "HD: 22% Remux or BluRay, 64% WEB-DL, 14% WEBRip or lower",
      }),
    ).toBeInTheDocument();
    expect(
      within(card).getByRole("group", {
        name: "4K: 17% Remux or BluRay, 80% WEB-DL, 3% WEBRip or lower",
      }),
    ).toBeInTheDocument();
    expect(card).toHaveTextContent("Remux / BluRayWEB-DLWEBRip / lower");
    expect(card).toHaveTextContent(
      "12 files below their Profile's cutoff: Upgrades wanted.",
    );
    expect(
      within(card).getByRole("table", { name: "Library quality" }),
    ).toBeInTheDocument();
  });

  it("leaves the cutoff line out when no file is below its Profile’s cutoff, and says 1 file for one", async () => {
    fakeStats(() => stats({ below_cutoff: 0 }));
    const { unmount } = renderStats();
    const card = await screen.findByRole("region", { name: "Library quality" });
    expect(card).not.toHaveTextContent("cutoff");
    unmount();
    fakeStats(() => stats({ below_cutoff: 1 }));
    renderStats();
    expect(
      await screen.findByText(
        "1 file below their Profile's cutoff: Upgrades wanted.",
      ),
    ).toBeInTheDocument();
  });

  it("shows a bar per Root folder and the growth line", async () => {
    fakeStats();
    renderStats();

    const card = await screen.findByRole("region", { name: "Storage" });
    expect(card).toHaveTextContent("/media/tv");
    expect(card).toHaveTextContent("1.1 TB free of 4 TB");
    expect(
      within(card).getByRole("progressbar", {
        name: "/media/movies: 69% used",
      }),
    ).toBeInTheDocument();
    expect(card).toHaveTextContent("Growing ~45 GB a week · Series take 82%");
  });

  it("leaves the growth out when no file came in", async () => {
    fakeStats(() =>
      stats({
        storage: {
          ...stats().storage,
          growth_bytes_per_week: null,
          series_share: null,
          months_until_full: null,
        },
      }),
    );
    renderStats();
    const card = await screen.findByRole("region", { name: "Storage" });
    expect(card).not.toHaveTextContent("Growing");
  });

  it("ranks the release groups", async () => {
    fakeStats();
    renderStats();
    const card = await screen.findByRole("region", {
      name: "Top release groups",
    });
    const list = within(card).getByRole("list", { name: "Top release groups" });
    expect(list).toHaveTextContent("NTb, 18 files imported");
    expect(list).toHaveTextContent("DON, 4 files imported");
    expect(list).toHaveTextContent("FLUX");
  });

  it("shows five release groups, then expands in place to the rest", async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      name: `Group${i + 1}`,
      files: 20 - i,
    }));
    fakeStats(() => stats({ release_groups: many }));
    renderStats();
    const card = await screen.findByRole("region", {
      name: "Top release groups",
    });
    const items = () =>
      within(
        within(card).getByRole("list", { name: "Top release groups" }),
      ).getAllByRole("listitem");
    expect(items()).toHaveLength(5);
    const more = within(card).getByRole("button", { name: "View All 8" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(items()).toHaveLength(8);
    await userEvent.click(
      within(card).getByRole("button", { name: "Show Fewer" }),
    );
    expect(items()).toHaveLength(5);
  });

  it("has no toggle when five groups or fewer", async () => {
    fakeStats();
    renderStats();
    const card = await screen.findByRole("region", {
      name: "Top release groups",
    });
    expect(within(card).queryByRole("button", { name: /View All/ })).toBeNull();
  });

  it("counts the Requests, how fast they were filled and who asked", async () => {
    fakeStats();
    renderStats();
    const card = await screen.findByRole("region", { name: "Requests" });
    expect(card).toHaveTextContent("14this month");
    expect(card).toHaveTextContent("1 d 4 hmedian to fulfil");
    expect(card).toHaveTextContent("2still searching");
    expect(card).toHaveTextContent("Ellie (Plex)");
    expect(card).toHaveTextContent("9 requests · 8 done");
  });

  it("says so when there is nothing to chart", async () => {
    fakeStats((r) => emptyStats(r));
    renderStats();
    expect(
      await screen.findByText("No files in the Library yet."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No Root folder could be read."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No files were imported in this range."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Nobody asked for anything in this range."),
    ).toBeInTheDocument();
  });
});

describe("on a phone", () => {
  it("shows four figures, Indexers with three columns and every card below", async () => {
    phone();
    fakeStats();
    renderStats();

    expect(
      await screen.findByRole("group", { name: "Wanted" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "Library" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Grabs per week" }),
    ).toBeInTheDocument();
    const ix = screen.getByRole("region", { name: "Indexers" });
    // The list hides columns by its own width in CSS, which jsdom does not apply: Hit survives longest.
    expect(
      within(ix).getByRole("button", { name: "NZBgeek" }).closest("tr"),
    ).toHaveTextContent("81%");
    for (const name of ["Download client", "Storage", "Requests"])
      expect(screen.getByRole("region", { name })).toBeInTheDocument();
  });
});
