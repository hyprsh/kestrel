import { on } from "../test/v2";
import { listReleases, searchVersion } from "@contract/acquire.ts";
import { getTitle } from "@contract/library.ts";
import { versionNumber, searchedScope } from "../test/grabs";
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import {
  detail,
  fakeLibrary,
  movieFile,
  row,
  version,
  type TitleDetail,
} from "../test/library";
import { fakeSeries, seriesRow } from "../test/series";
import { server } from "../test/server";
import {
  chooseTitleItem,
  openTitleMenu,
  openVersionMenu,
} from "../test/titleHeader";
import { findToast, toastRegion } from "../test/toasts";
import { releaseList } from "../test/grabs";
import { publishSearchFinished } from "../live/searchFinished";
import { openFromLibrary } from "../test/openFromLibrary";

/** The page's one Search button, which says how much it searches. */
const SEARCH = /^Search (\d+ )?Wanted( Episodes?)?$/;
const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type Posted = { path: string; version: number; body: unknown };

/** Records Search Now and Manual search calls; with `gone` Search Now answers 404. */
function recordSearches({ gone = false } = {}) {
  const sent: Posted[] = [];
  const read = async (r: Request) => {
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  };
  server.use(
    on(searchVersion, async ({ params, request, response }) => {
      sent.push({
        path: "search",
        version: versionNumber(params),
        body: await read(request),
      });
      if (gone)
        return response("default").json(
          {
            type: "about:blank",
            title: "not found",
            status: 404,
            code: "not_found",
            detail: "no such Version",
          },
          { status: 404 },
        );
      return response(202).json({ search_id: "search-1" });
    }),
    on(listReleases, async ({ params, request, response }) => {
      sent.push({
        path: "releases",
        version: versionNumber(params),
        body: searchedScope(request),
      });
      return response(200).json(releaseList());
    }),
  );
  return sent;
}

/** A Movie that holds its file in HD. */
function filledMovie() {
  const r = row(1, "Paddington", "Paddington");
  fakeLibrary([r]);
  serveTitle(
    detail(r, {
      versions: {
        hd: version(11, "hd-primary", "filled", { file: movieFile() }),
        uhd: null,
      },
    }),
  );
}

/** A Series that holds every episode in HD and lacks one of its two in 4K. */
function filledSeries() {
  fakeSeries();
  const coverage = (wanted: number) => ({
    episodes: 2,
    filled: 2 - wanted,
    wanted,
    long_missing: 0,
    unmonitored: 0,
    downloading: 0,
    downloading_long_missing: 0,
    size: 2 ** 30,
  });
  serveTitle(
    detail(seriesRow(5, "Breaking Bad"), {
      kind: "series",
      series_monitor: "all",
      versions: {
        hd: version(51, "hd-primary", "filled", { coverage: coverage(0) }),
        uhd: version(52, "4k-primary", "wanted", {
          coverage: coverage(1),
        }),
      },
    }),
  );
}

const serveTitle = (title: TitleDetail) =>
  server.use(on(getTitle, ({ response }) => response(200).json(title)));

/** Presses `button` on the card of the Version `slot`. */
async function pressOnCard(pane: HTMLElement, slot: string, button: string) {
  const card = await within(
    await within(pane).findByRole("list", { name: "Versions" }),
  ).findByRole("listitem", { name: slot });
  await userEvent.click(within(card).getByRole("button", { name: button }));
}

async function openPane(title: RegExp) {
  renderApp();
  await openFromLibrary(title);
  const pane = await screen.findByRole("region", { name: title });
  await within(pane).findByRole("button", { name: "Title actions" });
  return pane;
}

describe("the Search button on the Title page", () => {
  it("searches a Wanted Movie Version at once, named for its Slot, and says in a Toast it started, with a link to Activity", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    const sent = recordSearches();
    const pane = await openPane(/paddington/i);

    await userEvent.click(
      within(pane).getByRole("button", { name: "Search HD" }),
    );

    await waitFor(() =>
      expect(sent).toEqual([{ path: "search", version: 11, body: {} }]),
    );
    expect(
      await findToast("Search started for Paddington"),
    ).toBeInTheDocument();
    expect(
      within(await toastRegion()).getByRole("button", {
        name: "Watch in Health",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Searching…/)).not.toBeInTheDocument();
  });

  it("says in a Toast what the search found when the stream reports it done, grabbed or not", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    recordSearches();
    const pane = await openPane(/paddington/i);
    const finished = {
      search_id: "search-1",
      version_id: 11,
      title_id: 1,
      title: "Paddington",
      upgrade: false,
      grabbed: [],
    };

    await userEvent.click(
      within(pane).getByRole("button", { name: "Search HD" }),
    );
    await findToast("Search started for Paddington");
    act(() =>
      publishSearchFinished({ ...finished, outcome: "none", error: null }),
    );
    expect(
      await findToast("No Release found to grab for Paddington in HD"),
    ).toBeInTheDocument();

    await userEvent.click(
      within(pane).getByRole("button", { name: "Search HD" }),
    );
    act(() =>
      publishSearchFinished({
        ...finished,
        outcome: "grabbed",
        error: null,
        grabbed: ["Paddington.2014.1080p.WEB-DL-GRP"],
      }),
    );
    expect(
      await findToast(
        "Grabbed Paddington.2014.1080p.WEB-DL-GRP for Paddington in HD",
      ),
    ).toBeInTheDocument();
  });

  it("searches a Version from its own row and its menu", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    const sent = recordSearches();
    const pane = await openPane(/paddington/i);

    // The row's main action, on its closed header; the menu below it holds the rest.
    const versions = within(
      await within(pane).findByRole("region", { name: "Versions" }),
    );
    await userEvent.click(
      await versions.findByRole("button", { name: "Search Now" }),
    );
    await waitFor(() =>
      expect(sent).toEqual([{ path: "search", version: 11, body: {} }]),
    );
    const menu = await openVersionMenu(pane, "HD");
    expect(
      within(menu).queryByRole("menuitem", { name: "Search Now" }),
    ).not.toBeInTheDocument();
  });

  it("searches a Filled Movie Version for an Upgrade, and says so", async () => {
    filledMovie();
    const sent = recordSearches();
    const pane = await openPane(/paddington/i);

    await pressOnCard(pane, "HD", "Search for Upgrade");

    await findToast("Upgrade search started for Paddington in HD");
    expect(sent).toEqual([
      { path: "search", version: 11, body: { upgrade: true } },
    ]);
  });

  it("searches as usual for a Movie Version that is not Filled, though it holds a file that does not fit", async () => {
    const r = row(1, "Paddington", "Paddington");
    fakeLibrary([r]);
    serveTitle(
      detail(r, {
        versions: {
          hd: version(11, "hd-primary", "unreleased", {
            file: movieFile({ misfit: true }),
          }),
          uhd: null,
        },
      }),
    );
    const sent = recordSearches();
    const pane = await openPane(/paddington/i);

    await pressOnCard(pane, "HD", "Search Now");

    await findToast("Search started for Paddington");
    expect(sent).toEqual([{ path: "search", version: 11, body: {} }]);
  });

  it("searches a Movie Version for an Upgrade from its file in the header", async () => {
    filledMovie();
    const sent = recordSearches();
    const pane = await openPane(/paddington/i);

    const chips = within(pane).getByRole("group", { name: "Versions" });
    await userEvent.click(within(chips).getByRole("button", { name: /^HD:/ }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Upgrade Search" }),
    );

    await findToast("Upgrade search started for Paddington in HD");
    expect(sent).toEqual([
      { path: "search", version: 11, body: { upgrade: true } },
    ]);
  });

  it("says why an Upgrade search could not start", async () => {
    filledMovie();
    recordSearches({ gone: true });
    const pane = await openPane(/paddington/i);

    await pressOnCard(pane, "HD", "Search for Upgrade");

    expect(
      await findToast(
        "Could not search for an Upgrade of Paddington: no such Version",
      ),
    ).toBeInTheDocument();
  });

  it("searches a Filled Series Version for an Upgrade, and one with a Wanted episode for what is Wanted", async () => {
    filledSeries();
    const sent = recordSearches();
    const pane = await openPane(/breaking bad/i);

    await pressOnCard(pane, "HD", "Search for Upgrade");
    await findToast("Upgrade search started for Breaking Bad in HD");
    await pressOnCard(pane, "4K", "Search Now");
    await findToast("Search started for Breaking Bad");

    expect(sent).toEqual([
      { path: "search", version: 51, body: { upgrade: true } },
      { path: "search", version: 52, body: {} },
    ]);
  });

  it("searches the Filled Versions for Upgrades from Search All Versions, and the others for what is Wanted", async () => {
    filledSeries();
    const sent = recordSearches();
    const pane = await openPane(/breaking bad/i);

    await chooseTitleItem(pane, /Search All Versions/);

    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent).toContainEqual({
      path: "search",
      version: 51,
      body: { upgrade: true },
    });
    expect(sent).toContainEqual({ path: "search", version: 52, body: {} });
  });

  it("cannot search a Title that wants nothing, but still offers a manual search", async () => {
    fakeLibrary([
      row(1, "Paddington", "Paddington", {
        slots: {
          hd: {
            version_id: 11,
            profile: "hd-primary",
            state: "filled",
            long_missing: false,
          },
          uhd: null,
        },
      }),
    ]);
    recordSearches();
    const pane = await openPane(/paddington/i);

    expect(within(pane).queryByRole("button", { name: SEARCH })).toBeNull();
    expect(
      within(await openTitleMenu(pane)).getByRole("menuitem", {
        name: /Manual Search…/,
      }),
    ).toBeInTheDocument();
  });

  it("says why a search could not start", async () => {
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    recordSearches({ gone: true });
    const pane = await openPane(/paddington/i);

    await userEvent.click(
      within(pane).getByRole("button", { name: "Search HD" }),
    );

    expect(
      await findToast("Could not search Paddington: no such Version"),
    ).toBeInTheDocument();
  });

  it("searches every Wanted Version of a Series at once, and every Version from the Title menu", async () => {
    fakeSeries();
    const sent = recordSearches();
    const pane = await openPane(/breaking bad/i);

    await userEvent.click(within(pane).getByRole("button", { name: SEARCH }));
    await waitFor(() =>
      expect([...sent.map((s) => s.version)].sort()).toEqual([51, 52]),
    );
    expect(
      sent.every((s) => s.path === "search" && JSON.stringify(s.body) === "{}"),
    ).toBe(true);

    sent.length = 0;
    await chooseTitleItem(pane, /Search All Versions/);
    await waitFor(() =>
      expect([...sent.map((s) => s.version)].sort()).toEqual([51, 52]),
    );
  });

  it("asks which Version to search by hand when there are two", async () => {
    fakeSeries();
    const sent = recordSearches();
    const pane = await openPane(/breaking bad/i);

    const menu = await openTitleMenu(pane);
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((i) => i.textContent)
        .slice(0, 3),
    ).toEqual([
      "Manual Search: HD…Pick a Release yourself",
      "Manual Search: 4K…Pick a Release yourself",
      "Search All VersionsAlso look for Upgrades",
    ]);
    await userEvent.click(
      within(menu).getByRole("menuitem", { name: /Manual Search: 4K/ }),
    );
    await screen.findByRole("region", { name: "Manual search" });
    await waitFor(() =>
      expect(sent).toContainEqual({
        path: "releases",
        version: 52,
        body: null,
      }),
    );
  });
});
