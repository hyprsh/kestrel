import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { actionBar, queryActionBar, runQuiet } from "../test/actionBar";
import { server } from "../test/server";
import { findToast, toastRegion } from "../test/toasts";
import type {
  Adoption,
  AdoptionBulkRowResult,
  AdoptionFile,
  AdoptionRow,
  AdoptionRowsBulk,
} from "../api/adoption";
import {
  bulkAdoptionRows,
  commitAdoption,
  discardAdoption,
  getAdoption,
  listAdoptionRows,
  patchAdoption,
  patchAdoptionRow,
  scanAdoption,
} from "@contract/adoption.ts";
import { previewCleanup } from "@contract/imports.ts";
import { linkSeries, lookup } from "@contract/library.ts";
import { on } from "../test/v2";
import { goTo } from "../test/goTo";

type Row = AdoptionRow;

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const willAdopt = (r: Row) =>
  r.status === "matched" &&
  r.ticked &&
  r.files.some((f) => f.ticked && !f.left);

const summary = (rows: Row[]): Adoption["summary"] => ({
  adopting: rows.filter(willAdopt).length,
  matched: rows.filter((r) => r.status === "matched").length,
  needs_choice: rows.filter((r) => r.status === "needs_choice").length,
  skipped: rows.filter((r) => r.status === "skipped").length,
  duplicate: rows.filter((r) => r.files.some((f) => f.left === "duplicate"))
    .length,
  replacement: rows.filter((r) =>
    r.files.some((f) => f.action === "replace" && !f.left),
  ).length,
});

const file = (
  name: string,
  over: Partial<AdoptionFile> = {},
): AdoptionFile => ({
  path: `/data/media/movies/old/${name}.mkv`,
  to: `/data/media/movies/Paddington (2014) {tmdb-116149}/Paddington (2014) {tmdb-116149} - [HD] ${name}.mkv`,
  size: 8 << 30,
  resolution: "hd",
  profile_key: "hd-primary",
  score: 1750,
  action: "create",
  held_score: null,
  ticked: true,
  left: null,
  misfit: false,
  episodes: [],
  subtitles: [{ from: "/a.en.srt", to: "/b.eng.srt" }],
  ...over,
});

const matched: Row = {
  monitor: null,
  outcome: null,
  error: null,
  id: 1,
  kind: "movie",
  status: "matched",
  skip_reason: null,
  entry: "/data/media/movies/Paddington.2014.1080p",
  ticked: true,
  match: {
    tmdb_id: 116149,
    title: "Paddington",
    year: 2014,
    title_id: null,
    tvdb_id: null,
    has_poster: false,
    source: "name",
    folder: "Paddington (2014) {tmdb-116149}",
  },
  candidates: [],
  files: [file("main"), file("copy", { left: "duplicate", score: 10 })],
};
const doubtful: Row = {
  monitor: null,
  outcome: null,
  error: null,
  id: 2,
  kind: "movie",
  status: "needs_choice",
  skip_reason: null,
  entry: "/data/media/movies/The Lost",
  ticked: false,
  match: null,
  candidates: [
    {
      tmdb_id: 77,
      title: "The Lost Film",
      year: 2020,
      suggested: false,
      confident: false,
    },
  ],
  files: [],
};
const broken: Row = {
  monitor: null,
  outcome: null,
  error: null,
  id: 3,
  kind: "movie",
  status: "skipped",
  skip_reason: "invalid",
  entry: "/data/media/movies/Broken",
  ticked: false,
  match: null,
  candidates: [],
  files: [],
};

const series: Row = {
  monitor: null,
  outcome: null,
  error: null,
  id: 4,
  kind: "series",
  status: "matched",
  skip_reason: null,
  entry: "/data/media/tv/Breaking Bad",
  ticked: true,
  match: {
    tmdb_id: 1396,
    tvdb_id: 81189,
    title: "Breaking Bad",
    year: 2008,
    title_id: null,
    has_poster: false,
    source: "tag",
    folder: "Breaking Bad (2008) {tvdb-81189}",
  },
  candidates: [],
  files: [
    file("e1", { episodes: [{ season: 1, number: 1 }] }),
    file("e23", {
      episodes: [
        { season: 1, number: 2 },
        { season: 1, number: 3 },
      ],
    }),
    file("uhd", { resolution: "uhd", episodes: [{ season: 2, number: 1 }] }),
    file("stray", { left: "unmatched", ticked: false }),
    file("nouhd", {
      resolution: "uhd",
      left: "no_enabled_profile",
      ticked: false,
      profile_key: null,
    }),
  ],
};
const orphan: Row = {
  ...broken,
  id: 5,
  kind: "series",
  skip_reason: "not_on_tvdb",
  entry: "/data/media/tv/Orphan Show",
};

const inFilter = (r: Row, f: string | undefined) => {
  switch (f) {
    case undefined:
    case "all":
      return true;
    case "duplicate":
      return r.files.some((x) => x.left === "duplicate");
    case "replacement":
      return r.files.some((x) => x.action === "replace" && !x.left);
    default:
      return r.status === f;
  }
};

type Bulk = AdoptionRowsBulk;

export function fakeAdoption(rows: Row[] = [matched, doubtful, broken]) {
  const state = {
    plan: "idle" as Adoption["state"],
    revision: 1,
    rows,
    patches: [] as { id: string; body: unknown }[],
    commits: [] as unknown[],
    bulks: [] as Bulk[],
    monitor: "all" as Adoption["monitor"],
    /** The bodies of every PATCH /adoption. */
    planPatches: [] as unknown[],
    /** The `limit`, `cursor` and `filter` of every GET /adoption/rows. */
    pages: [] as {
      limit: string | null;
      cursor: string | null;
      filter: string | null;
    }[],
  };
  const adoption = (): Adoption => ({
    state: state.plan,
    progress: { done: 0, total: 0, current: null },
    summary: summary(state.plan === "planned" ? state.rows : []),
    revision: state.revision,
    error: null,
    scanned_at: null,
    result: null,
    monitor: state.monitor,
  });
  server.use(
    on(getAdoption, ({ response }) => response(200).json(adoption())),
    on(patchAdoption, async ({ request, response }) => {
      const body = (await request.clone().json()) as {
        monitor: Adoption["monitor"];
      };
      state.planPatches.push(body);
      state.monitor = body.monitor;
      state.revision++;
      return response(200).json(adoption());
    }),
    on(scanAdoption, ({ response }) => {
      state.plan = "planned";
      state.revision++;
      return response(202).json(adoption());
    }),
    on(listAdoptionRows, ({ request, response }) => {
      const q = new URL(request.url).searchParams;
      state.pages.push({
        limit: q.get("limit"),
        cursor: q.get("cursor"),
        filter: q.get("filter"),
      });
      const kept = state.rows.filter((r) =>
        inFilter(r, q.get("filter") ?? undefined),
      );
      const at = Number(q.get("cursor") ?? 0);
      const end = at + Number(q.get("limit") ?? 100);
      return response(200).json({
        items: kept.slice(at, end),
        next_cursor: end < kept.length ? String(end) : null,
        total: kept.length,
        counts: summary(state.rows),
      });
    }),
    on(bulkAdoptionRows, async ({ request, response }) => {
      const body = (await request.clone().json()) as Bulk;
      state.bulks.push(body);
      const targets = state.rows.filter((r) =>
        body.row_ids ? body.row_ids.includes(r.id) : inFilter(r, body.filter),
      );
      const items: AdoptionBulkRowResult[] = [];
      const item = (
        row_id: number,
        result: AdoptionBulkRowResult["result"],
        over: Partial<AdoptionBulkRowResult>,
      ) =>
        items.push({
          row_id,
          result,
          reason: null,
          message: null,
          status: null,
          skip_reason: null,
          ...over,
        });
      for (const r of targets) {
        const pick = r.candidates.find((c) => c.suggested);
        if (body.action === "accept_suggested") {
          if (r.status !== "needs_choice")
            item(r.id, "left", { reason: "not_needs_choice" });
          else if (!pick?.confident)
            item(r.id, "left", {
              reason: pick ? "not_confident" : "no_suggestion",
            });
          else {
            Object.assign(r, {
              status: "matched",
              ticked: true,
              match: {
                tmdb_id: pick.tmdb_id,
                title: pick.title,
                year: pick.year,
                title_id: null,
                tvdb_id: null,
                has_poster: false,
                source: "chosen",
                folder: "x",
              },
              files: [file("x")],
            });
            item(r.id, "changed", { status: "matched" });
          }
        } else if (body.action === "set_monitor") {
          if (r.match?.title_id) item(r.id, "left", { reason: "tracked" });
          else {
            r.monitor = body.monitor!;
            item(r.id, "changed", { status: r.status });
          }
        } else if (r.status !== "matched")
          item(r.id, "left", { reason: "not_matched" });
        else {
          r.ticked = body.action === "tick";
          item(r.id, "changed", { status: "matched" });
        }
      }
      state.revision++;
      return response(200).json({ revision: state.revision, items });
    }),
    on(patchAdoptionRow, async ({ params, request, response }) => {
      const body = await request.clone().json();
      state.patches.push({ id: String(params.id), body });
      state.revision++;
      if ("monitor" in body)
        state.rows = state.rows.map((r) =>
          String(r.id) === String(params.id)
            ? { ...r, monitor: body.monitor as Row["monitor"] }
            : r,
        );
      if ("ticked" in body)
        state.rows = state.rows.map((r) =>
          String(r.id) === String(params.id)
            ? { ...r, ticked: body.ticked as boolean }
            : r,
        );
      if ("tmdb_id" in body) {
        state.rows = state.rows.map((r) =>
          r.id === 2
            ? {
                ...r,
                status: "matched",
                ticked: true,
                match: {
                  tmdb_id: 77,
                  title: "The Lost Film",
                  year: 2020,
                  title_id: null,
                  tvdb_id: null,
                  has_poster: false,
                  source: "chosen",
                  folder: "The Lost Film (2020) {tmdb-77}",
                },
                files: [file("lost")],
              }
            : r,
        );
      }
      return response(200).json(
        state.rows.find((r) => String(r.id) === String(params.id))!,
      );
    }),
    on(commitAdoption, async ({ request, response }) => {
      state.commits.push(await request.clone().json());
      state.plan = "idle";
      return response(202).json(adoption());
    }),
  );
  return state;
}

async function openAdoption() {
  const user = userEvent.setup();
  renderApp();
  await goTo("Settings");
  await user.click(await screen.findByRole("link", { name: "Library" }));
  await user.click(
    await screen.findByRole("button", { name: /scan for unmanaged files/i }),
  );
  return user;
}

describe("Adoption while loading", () => {
  it("shows Skeleton rows, announced once, until the plan loads", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    fakeAdoption();
    server.use(
      on(getAdoption, async ({ response }) => {
        await held;
        return response(200).json({
          state: "idle",
          progress: { done: 0, total: 0, current: null },
          summary: summary([]),
          revision: 1,
          error: null,
          scanned_at: null,
          result: null,
          monitor: "all",
        });
      }),
    );
    renderApp();
    const user = userEvent.setup();
    await goTo("Settings");
    await user.click(await screen.findByRole("link", { name: "Library" }));
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent("Loading");
    expect(
      screen.queryByRole("button", { name: /scan for unmanaged files/i }),
    ).not.toBeInTheDocument();
    release();
    expect(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    ).toBeInTheDocument();
  });
});

describe("Adoption review", () => {
  it("shows the poster of an entry matched to a tracked Title, the placeholder without a request when it has none, and nothing for a new Title", async () => {
    const withPoster: Row = {
      ...matched,
      id: 6,
      entry: "/data/media/movies/Has",
      match: { ...matched.match!, title: "Has", title_id: 9, has_poster: true },
    };
    const noPoster: Row = {
      ...matched,
      id: 7,
      entry: "/data/media/movies/Lacks",
      match: {
        ...matched.match!,
        title: "Lacks",
        title_id: 10,
        has_poster: false,
      },
    };
    fakeAdoption([withPoster, noPoster, matched]);
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    const item = async (title: string) =>
      (await screen.findByText(title)).closest("li")!;
    expect(
      (await item("Has (2014)")).querySelector("[data-poster] img"),
    ).toHaveAttribute("src", expect.stringMatching(/\/titles\/9\/poster$/));
    const lacks = await item("Lacks (2014)");
    expect(lacks.querySelector("[data-poster]")).toBeInTheDocument();
    expect(lacks.querySelector("[data-poster] img")).not.toBeInTheDocument();
    expect(
      (await item("Paddington (2014)")).querySelector("[data-poster]"),
    ).not.toBeInTheDocument();
  });

  it("shows a Series with its episodes, the Versions it proposes, unmatched files and a Series not on TheTVDB", async () => {
    fakeAdoption([series, orphan]);
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    expect(
      await screen.findByText(
        "Kestrel could not find it on TheTVDB, so it cannot manage it",
      ),
    ).toBeInTheDocument();
    const row = screen
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes("Breaking Bad (2008)"))!;
    expect(row).toHaveTextContent("HD: 3 episodes, 4K: 1 episode");
    expect(row).toHaveTextContent("S01E02-E03");
    expect(row).toHaveTextContent("No matching episode, left in place");
    expect(row).toHaveTextContent("No enabled 4K Profile, left in place");
    expect(
      screen.getByText(
        "Kestrel could not find it on TheTVDB, so it cannot manage it",
      ),
    ).toBeInTheDocument();
  });

  it("takes the TheTVDB id of a Series it was skipped for, then settles the row", async () => {
    const state = fakeAdoption([orphan]);
    const sent: unknown[] = [];
    server.use(
      on(lookup, ({ response }) =>
        response(200).json({
          items: [
            {
              kind: "series",
              tmdb_id: 9001,
              tvdb_id: null,
              title: "Orphan Show",
              year: null,
              poster: null,
              ratings: [],
              origin_country: null,
              network: null,
              seasons: null,
              runtime_minutes: null,
              in_library: null,
              addable: false,
              not_addable_reason: "not_on_tvdb",
            },
          ],
          did_you_mean: null,
        }),
      ),
      on(linkSeries, async ({ request, response }) => {
        sent.push(await request.json());
        return response(200).json({ tvdb_id: 7, name: "Orphan Show" });
      }),
    );
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    await user.type(
      await screen.findByRole("textbox", { name: "Search for Orphan Show" }),
      "tmdb:9001{Enter}",
    );
    await user.click(
      await screen.findByRole("button", { name: "Pick Orphan Show" }),
    );
    expect(state.patches).toEqual([]);
    await user.type(
      screen.getByRole("textbox", {
        name: "TheTVDB link or id for Orphan Show",
      }),
      "7{Enter}",
    );
    await waitFor(() =>
      expect(state.patches).toEqual([{ id: "5", body: { tmdb_id: 9001 } }]),
    );
    expect(sent).toEqual([{ tvdb: "7" }]);
  });

  it("scans, shows matched, needs-choice and skipped rows, settles a choice and commits the plan it reviewed", async () => {
    const state = fakeAdoption();
    const user = await openAdoption();

    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    expect(
      await screen.findByText("1 matched, 1 need a choice, 1 skipped"),
    ).toBeInTheDocument();
    const items = await screen.findAllByRole("listitem");
    const main = items.find((li) =>
      li.textContent?.includes("Paddington (2014)"),
    )!;
    expect(
      within(main).getByLabelText("Adopt Paddington (2014)"),
    ).toBeChecked();
    expect(main).toHaveTextContent("Duplicate, left in place");
    expect(main).toHaveTextContent("1 subtitle");
    expect(screen.getByText("No readable video file")).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Use The Lost Film (2020)" }),
    );
    expect(
      await screen.findByLabelText("Adopt The Lost Film (2020)"),
    ).toBeChecked();
    expect(state.patches).toEqual([{ id: "2", body: { tmdb_id: 77 } }]);

    await user.click(screen.getByRole("button", { name: "Adopt 2 Titles" }));
    await screen.findByRole("button", { name: /scan for unmanaged files/i });
    expect(state.commits).toEqual([{ revision: state.revision }]);
    expect(await findToast("Adopting the plan started")).toBeInTheDocument();
    expect(
      within(await toastRegion()).queryByRole("button", {
        name: "Watch in Health",
      }),
    ).not.toBeInTheDocument();
  });

  it("says in a Toast that the scan started, that a plan was discarded, and why a call failed", async () => {
    fakeAdoption();
    server.use(on(discardAdoption, ({ response }) => response(204).empty()));
    const user = await openAdoption();

    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );
    expect(
      await findToast("Scan for unmanaged files started"),
    ).toBeInTheDocument();

    await user.click(
      await screen.findByRole("button", { name: "Discard Plan" }),
    );
    expect(await findToast("Adoption plan discarded")).toBeInTheDocument();
  });

  it("shows why a scan could not start, inline", async () => {
    fakeAdoption();
    server.use(
      on(scanAdoption, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 409,
            code: "conflict",
            detail: "a scan is already running",
          },
          { status: 409 },
        ),
      ),
    );
    const user = await openAdoption();

    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    expect(
      await screen.findByText("a scan is already running"),
    ).toBeInTheDocument();
  });

  const conflict = (detail: string) => ({
    type: "about:blank",
    title: "x",
    status: 409,
    code: "conflict",
    detail,
  });

  it("shows why adopting the plan failed, and no started Toast", async () => {
    fakeAdoption();
    server.use(
      on(commitAdoption, ({ response }) =>
        response("default").json(conflict("the plan changed under you"), {
          status: 409,
        }),
      ),
    );
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    await user.click(
      await screen.findByRole("button", { name: /^Adopt \d+ Titles?$/ }),
    );

    expect(
      await screen.findByText("the plan changed under you"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Adopting the plan started"),
    ).not.toBeInTheDocument();
  });

  it("shows why discarding the plan failed, and no discarded Toast", async () => {
    fakeAdoption();
    server.use(
      on(discardAdoption, ({ response }) =>
        response("default").json(conflict("a commit is running"), {
          status: 409,
        }),
      ),
    );
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    await user.click(
      await screen.findByRole("button", { name: "Discard Plan" }),
    );

    expect(await screen.findByText("a commit is running")).toBeInTheDocument();
    expect(
      screen.queryByText("Adoption plan discarded"),
    ).not.toBeInTheDocument();
  });

  it("offers Clean up for the adopted folders once Titles were adopted", async () => {
    const previews: unknown[] = [];
    fakeAdoption();
    server.use(
      on(getAdoption, ({ response }) =>
        response(200).json({
          state: "idle",
          progress: { done: 0, total: 0, current: null },
          summary: {
            matched: 0,
            needs_choice: 0,
            skipped: 0,
            duplicate: 0,
            replacement: 0,
            adopting: 0,
          },
          revision: 3,
          error: null,
          scanned_at: null,
          monitor: "all",
          result: {
            adopted: 2,
            failed: 0,
            title_ids: [3, 4],
            outcomes: {
              adopted: 2,
              failed: 0,
              skipped: 0,
              not_chosen: 0,
              unticked: 0,
            },
          },
        }),
      ),
      on(previewCleanup, async ({ request, response }) => {
        previews.push(await request.clone().json());
        return response(200).json({ preview_id: "p1", categories: [] });
      }),
    );
    const user = await openAdoption();

    await user.click(
      await screen.findByRole("button", { name: "Clean Up Adopted Folders" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /look for unmanaged files/i }),
    );

    expect(previews).toEqual([{ title_ids: [3, 4] }]);
  });

  it("opens from the Library", async () => {
    fakeAdoption();
    const user = userEvent.setup();
    renderApp();
    await goTo("Library");
    await user.click(
      await screen.findByRole("button", { name: "Library actions" }),
    );
    await user.click(
      screen.getByRole("menuitem", { name: /^Adopt Existing Library/ }),
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Adopt existing library" }),
    ).toBeInTheDocument();
  });

  it("unticking a row leaves it out of the count", async () => {
    fakeAdoption();
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );

    await user.click(await screen.findByLabelText("Adopt Paddington (2014)"));

    expect(
      await screen.findByRole("button", { name: "Adopt 0 Titles" }),
    ).toBeDisabled();
  });
});

const moreRows = (n: number, over: Partial<Row> = {}): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    ...matched,
    id: 100 + i,
    entry: `/data/media/movies/Film ${i}`,
    match: { ...matched.match!, title: `Film ${i}`, year: 2000 },
    files: [file(`f${i}`)],
    ...over,
  }));

describe("Adoption review of a large plan", () => {
  async function openPlan(rows: Row[]) {
    const state = fakeAdoption(rows);
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );
    return { state, user };
  }

  it("shows the rows a page at a time and loads the next page on request", async () => {
    const { state, user } = await openPlan(moreRows(250));

    expect(await screen.findByText("Showing 100 of 250")).toBeInTheDocument();
    // A role query walks the whole accessibility tree, which is what made this test slow under load.
    expect(
      [...document.querySelectorAll("li")].filter((li) =>
        li.textContent?.includes("Film "),
      ),
    ).toHaveLength(100);
    await user.click(screen.getByRole("button", { name: "Show More" }));
    expect(await screen.findByText("Showing 200 of 250")).toBeInTheDocument();
    expect(state.pages.at(-1)).toEqual({
      limit: "100",
      cursor: "100",
      filter: null,
    });
    expect(
      screen.getByRole("button", { name: "Adopt 250 Titles" }),
    ).toBeInTheDocument();
  });

  it("asks the server for the chosen filter", async () => {
    const { state, user } = await openPlan([...moreRows(3), doubtful]);

    await user.selectOptions(
      await screen.findByRole("combobox", { name: "Show" }),
      "needs_choice",
    );

    expect(await screen.findByText("Showing 1 of 1")).toBeInTheDocument();
    expect(state.pages.at(-1)?.filter).toBe("needs_choice");
  });

  it("leaves out the selected rows by id", async () => {
    const { state, user } = await openPlan(moreRows(3));

    await user.click(await screen.findByLabelText("Select Film 0"));
    await user.click(screen.getByLabelText("Select Film 1"));
    expect(actionBar()).toHaveTextContent("2 selected");
    await runQuiet(actionBar(), "Mark to Leave");

    expect(
      await screen.findByRole("button", { name: "Adopt 1 Title" }),
    ).toBeInTheDocument();
    expect(state.bulks).toEqual([{ action: "untick", row_ids: [100, 101] }]);
  });

  it("selects every row of the filter across pages and sends the filter, not the ids", async () => {
    const { state, user } = await openPlan(moreRows(120));

    await user.click(await screen.findByLabelText("Select Film 0"));
    await runQuiet(actionBar(), "Select All 120");
    expect(actionBar()).toHaveTextContent("120 selected");
    await runQuiet(actionBar(), "Mark to Leave");

    expect(
      await screen.findByRole("button", { name: "Adopt 0 Titles" }),
    ).toBeDisabled();
    expect(state.bulks).toEqual([{ action: "untick", filter: "all" }]);
    expect(queryActionBar()).not.toBeInTheDocument(); // nothing is selected after the action
  });

  it("offers both select-all controls before a single row is ticked", async () => {
    const { state, user } = await openPlan(moreRows(120));

    expect(await screen.findByText("Showing 100 of 120")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Select All 100 Shown" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Select All 120 in This Filter" }),
    );
    expect(actionBar()).toHaveTextContent("120 selected");
    await runQuiet(actionBar(), "Mark to Leave");

    expect(state.bulks).toEqual([{ action: "untick", filter: "all" }]);
  });

  it("offers no action on a selection before anything is selected", async () => {
    await openPlan(moreRows(120));

    await screen.findByText("Showing 100 of 120");
    expect(
      screen.queryByRole("button", { name: "Mark to Leave" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear Selection" }),
    ).not.toBeInTheDocument();
    expect(queryActionBar()).not.toBeInTheDocument();
  });

  it('says so when leaving one row out ends "all in this filter", and then names the rows left by id', async () => {
    const { state, user } = await openPlan(moreRows(120));

    await user.click(
      await screen.findByRole("button", {
        name: "Select All 120 in This Filter",
      }),
    );
    await user.click(screen.getByLabelText("Select Film 3"));

    const bar = actionBar();
    expect(bar).toHaveTextContent("99 selected");
    // The bar offers the whole filter again: "Select All 120" is how it says this is no longer all of it.
    await user.click(within(bar).getByRole("button", { name: "More Actions" }));
    expect(
      screen.getByRole("menuitem", { name: "Select All 120" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await runQuiet(actionBar(), "Mark to Leave");

    expect(state.bulks).toHaveLength(1);
    expect(state.bulks[0].filter).toBeUndefined();
    expect(state.bulks[0].row_ids).toHaveLength(99);
    expect(state.bulks[0].row_ids).not.toContain(103);
  });

  it("accepts the confident suggestions of a selection", async () => {
    const hesitant: Row = {
      ...doubtful,
      id: 20,
      entry: "/data/media/movies/Hesitant",
      candidates: [
        {
          tmdb_id: 9,
          title: "Maybe",
          year: 2001,
          suggested: true,
          confident: false,
        },
      ],
    };
    const sure: Row = {
      ...doubtful,
      id: 21,
      entry: "/data/media/movies/Sure",
      candidates: [
        {
          tmdb_id: 77,
          title: "The Lost Film",
          year: 2020,
          suggested: true,
          confident: true,
        },
        {
          tmdb_id: 78,
          title: "Another Lost Film",
          year: 2019,
          suggested: false,
          confident: false,
        },
      ],
    };
    const { state, user } = await openPlan([sure, hesitant]);

    await screen.findByRole("button", {
      name: "Accept Suggested Match: The Lost Film (2020)",
    });
    await user.click(screen.getByLabelText("Select Sure"));
    await user.click(screen.getByLabelText("Select Hesitant"));
    await runQuiet(actionBar(), "Accept Suggested Matches");

    expect(state.bulks).toEqual([
      { action: "accept_suggested", row_ids: [21, 20] },
    ]);
    expect(
      await screen.findByText(
        "Accepted 1 suggested match. 1 left for you because the suggestion is not confident enough.",
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByLabelText("Adopt The Lost Film (2020)"),
    ).toBeChecked();
  });

  it("accepts one row from its own suggested button", async () => {
    const sure: Row = {
      ...doubtful,
      candidates: [
        {
          tmdb_id: 77,
          title: "The Lost Film",
          year: 2020,
          suggested: true,
          confident: true,
        },
      ],
    };
    const { state, user } = await openPlan([sure]);

    await user.click(
      await screen.findByRole("button", {
        name: "Accept Suggested Match: The Lost Film (2020)",
      }),
    );

    expect(state.patches).toEqual([{ id: "2", body: { tmdb_id: 77 } }]);
  });
});

describe("Adoption monitoring", () => {
  async function openPlan(rows: Row[]) {
    const state = fakeAdoption(rows);
    const user = await openAdoption();
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );
    return { state, user };
  }
  const tracked: Row = {
    ...matched,
    id: 6,
    entry: "/data/media/movies/Tracked",
    match: { ...matched.match!, title: "Tracked", title_id: 9 },
  };

  it("chooses how the whole plan is monitored and stores it on the plan", async () => {
    const { state, user } = await openPlan([matched, series]);

    const choice = await screen.findByRole("combobox", { name: "Monitoring" });
    expect(choice).toHaveValue("all");
    expect(
      within(choice)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Monitored", "Series: future episodes only", "Unmonitored"]);
    await user.selectOptions(choice, "none");

    expect(state.planPatches).toEqual([{ monitor: "none" }]);
    expect(
      await screen.findByRole("combobox", { name: "Monitoring" }),
    ).toHaveValue("none");
  });

  it("lets a row choose for itself, a Series with its future episodes choice and a Movie without", async () => {
    const { state, user } = await openPlan([matched, series]);

    const movie = await screen.findByRole("combobox", {
      name: "Monitoring of Paddington (2014)",
    });
    expect(
      within(movie)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Monitored", "Unmonitored"]);
    const show = screen.getByRole("combobox", {
      name: "Monitoring of Breaking Bad (2008)",
    });
    expect(
      within(show)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["All episodes", "Future episodes only", "Unmonitored"]);
    await user.selectOptions(show, "future");

    expect(state.patches).toEqual([{ id: "4", body: { monitor: "future" } }]);
    expect(
      await screen.findByRole("combobox", {
        name: "Monitoring of Breaking Bad (2008)",
      }),
    ).toHaveValue("future");
  });

  it("offers no choice on a row for a Title Kestrel already tracks", async () => {
    await openPlan([tracked]);

    await screen.findByLabelText("Adopt Tracked (2014)");
    expect(
      screen.queryByRole("combobox", { name: /Monitoring of/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Keeps its own monitoring")).toBeInTheDocument();
  });

  it("sets the monitoring of a selection and says which rows kept their own", async () => {
    const { state, user } = await openPlan([matched, series, tracked]);

    await user.click(
      await screen.findByLabelText("Select Paddington.2014.1080p"),
    );
    await user.click(screen.getByLabelText("Select Tracked"));
    await runQuiet(actionBar(), "Unmonitor");

    expect(state.bulks).toEqual([
      { action: "set_monitor", monitor: "none", row_ids: [1, 6] },
    ]);
    expect(
      await screen.findByText(
        "Set 1 row to Unmonitored. 1 left as they were because the Title is in the Library and keeps its monitoring.",
      ),
    ).toBeInTheDocument();
  });
});

describe("Adoption review on a phone", () => {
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

  const scanned = async (rows?: Row[]) => {
    const state = fakeAdoption(rows);
    state.plan = "planned";
    renderApp();
    await goTo("Adopt files");
    return state;
  };

  it("opens from the Settings section and scans", async () => {
    fakeAdoption();
    const user = userEvent.setup();
    renderApp();
    await goTo("Settings");
    await user.click(
      await screen
        .findByRole("navigation", { name: "Settings sections" })
        .then((n) => within(n).getByRole("button", { name: /^Library/ })),
    );
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );
    await user.click(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    );
    expect(
      await screen.findByRole("button", { name: "Adopt 1 Title" }),
    ).toBeEnabled();
  });

  it("ticks what will be adopted row by row, with one button that adopts", async () => {
    const user = userEvent.setup();
    const state = await scanned();
    expect(await screen.findByRole("tab", { name: "Ready 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const box = await screen.findByRole("checkbox", {
      name: "Adopt Paddington (2014)",
    });
    expect(box).toBeChecked();
    expect(screen.queryByRole("combobox", { name: "Show" })).toBeNull();
    expect(screen.queryByRole("button", { name: /select all/i })).toBeNull();

    await user.click(box);
    expect(state.patches.at(-1)).toEqual({
      id: "1",
      body: { ticked: false },
    });
    const adopt = await screen.findByRole("button", { name: "Adopt 0 Titles" });
    expect(adopt).toBeDisabled();
  });

  it("unticks and ticks every ready Title at once", async () => {
    const user = userEvent.setup();
    const state = await scanned();
    await user.click(await screen.findByRole("button", { name: "Untick All" }));
    expect(state.bulks.at(-1)).toEqual({
      action: "untick",
      filter: "matched",
    });
    await user.click(await screen.findByRole("button", { name: "Tick All" }));
    expect(state.bulks.at(-1)).toEqual({ action: "tick", filter: "matched" });
  });

  it("opens a row's files and monitoring in a panel", async () => {
    const user = userEvent.setup();
    await scanned();
    await user.click(
      await screen.findByRole("button", {
        name: "Details of Paddington (2014)",
      }),
    );
    const panel = await screen.findByRole("dialog", {
      name: "Paddington (2014)",
    });
    expect(
      within(panel).getByRole("combobox", {
        name: "Monitoring of Paddington (2014)",
      }),
    ).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("settles a row that needs a choice from Choose, and says which were skipped", async () => {
    const user = userEvent.setup();
    await scanned();
    await user.click(await screen.findByRole("tab", { name: "Needs you 1" }));
    await user.click(
      await screen.findByRole("button", { name: "Choose for The Lost" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /Use The Lost Film/ }),
    );
    expect(
      await screen.findByRole("button", { name: "Adopt 2 Titles" }),
    ).toBeEnabled();
    expect(screen.queryByRole("dialog")).toBeNull(); // the row left the list
    await user.click(screen.getByRole("tab", { name: "Skipped 1" }));
    expect(await screen.findByText("Broken")).toBeInTheDocument();
  });

  it("stays on Needs you when the first choice makes a Title ready", async () => {
    const user = userEvent.setup();
    await scanned([doubtful, broken]);
    await user.click(
      await screen.findByRole("button", { name: "Choose for The Lost" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /Use The Lost Film/ }),
    );
    await screen.findByRole("tab", { name: "Ready 1" });
    expect(screen.getByRole("tab", { name: "Needs you 0" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    // The settled row's panel stays shut in the list it moved to.
    await user.click(screen.getByRole("tab", { name: "Ready 1" }));
    await screen.findByRole("checkbox", { name: /Adopt The Lost/ });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ticks only what will really be adopted, and says why not", async () => {
    const user = userEvent.setup();
    const replacement: Row = {
      ...matched,
      id: 6,
      files: [file("newer", { action: "replace", ticked: false })],
    };
    const duplicate: Row = {
      ...matched,
      id: 7,
      match: { ...matched.match!, title: "Paddington 2" },
      files: [file("again", { left: "duplicate" })],
    };
    const state = await scanned([replacement, duplicate]);
    const box = await screen.findByRole("checkbox", {
      name: "Adopt Paddington (2014)",
    });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/would replace the current file/)).toBeVisible();
    const dead = screen.getByRole("checkbox", {
      name: "Adopt Paddington 2 (2014)",
    });
    expect(dead).not.toBeChecked();
    expect(dead).toBeDisabled();
    expect(screen.getByText("Duplicate, left in place")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Tick All" })).toBeNull();

    await user.click(box);
    expect(state.patches.at(-1)).toEqual({
      id: "6",
      body: {
        ticked: true,
        files: [{ path: replacement.files[0].path, ticked: true }],
      },
    });
  });

  it("marks a file its Profile does not accept", async () => {
    const user = userEvent.setup();
    await scanned([{ ...matched, files: [file("main", { misfit: true })] }]);
    await user.click(
      await screen.findByRole("button", {
        name: "Details of Paddington (2014)",
      }),
    );
    expect(
      await screen.findByText(/Not accepted by the Profile/),
    ).toBeVisible();
  });

  it("accepts every suggested match from Needs you", async () => {
    const user = userEvent.setup();
    const state = await scanned([doubtful]);
    await user.click(
      await screen.findByRole("button", { name: "Accept Suggested Matches" }),
    );
    expect(state.bulks.at(-1)).toEqual({
      action: "accept_suggested",
      filter: "needs_choice",
    });
  });

  it("keeps monitoring and Discard Plan under its actions menu", async () => {
    const user = userEvent.setup();
    const state = await scanned();
    await user.click(
      await screen.findByRole("button", { name: "Adopt files actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Discard Plan" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("menuitemradio", { name: "Unmonitored" }),
    );
    expect(state.planPatches).toEqual([{ monitor: "none" }]);
  });

  it("opens on Needs you when nothing is matched", async () => {
    await scanned([doubtful, broken]);
    expect(
      await screen.findByRole("tab", { name: "Needs you 1" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("is reached from More", async () => {
    fakeAdoption();
    renderApp();
    await goTo("Adopt files");
    expect(screen.getByRole("banner")).toHaveTextContent("Adopt files");
    expect(
      await screen.findByRole("button", { name: /scan for unmanaged files/i }),
    ).toBeInTheDocument();
  });
});
