import { searchVersion } from "@contract/acquire.ts";
import { versionNumber } from "../test/grabs";
import { on } from "../test/v2";
import { getTitle } from "@contract/library.ts";
import type { Reply } from "@contract/route.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { mapVersions, detail, fakeLibrary, row } from "../test/library";
import { fakeSeries, seriesRow } from "../test/series";
import { server } from "../test/server";

type LastSearch = NonNullable<
  NonNullable<Reply<typeof getTitle>["versions"]["hd"]>["last_search"]
>;

const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 3_600_000).toISOString();

/** A Movie that has been Wanted for 12 days, its Version carrying `last`. */
function wantedMovie(last: LastSearch | null) {
  const r = row(1, "Paddington", "Paddington");
  fakeLibrary([r]);
  server.use(
    on(getTitle, ({ response }) => {
      const d = detail(r);
      return response(200).json({
        ...d,
        versions: mapVersions(d.versions, (v) => ({
          ...v,
          state: "wanted",
          wanted_since: new Date(Date.now() - 12 * 86_400_000).toISOString(),
          last_search: last,
        })),
      });
    }),
  );
}

async function openMovie() {
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  const pane = await screen.findByRole("region", { name: /paddington/i });
  await within(pane).findByRole("button", { name: "Title actions" });
  return within(await within(pane).findByRole("listitem", { name: "HD" }));
}

const none: LastSearch = {
  at: hoursAgo(2),
  releases: 23,
  outcome: "nothing_fit",
  reasons: [{ code: "language", detail: "German", count: 23 }],
  upgrade: false,
};

describe("a Wanted Version’s search line", () => {
  it("says how long it has been Wanted, and when it was last searched and why none fit, with the full text as a tooltip", async () => {
    wantedMovie(none);
    const card = await openMovie();

    expect(await card.findByText(/^Wanted 12 days/)).toBeInTheDocument();
    const line = card.getByText(/^Last search 2 h ago/);
    expect(line).toHaveTextContent(
      "Last search 2 h ago · 23 releases, all German only",
    );
    expect(line).toHaveAttribute("title", line.textContent!);
  });

  it("says it was not searched yet", async () => {
    wantedMovie(null);
    const card = await openMovie();

    expect(await card.findByText("Not searched yet")).toBeInTheDocument();
  });

  it.each([
    ["no_indexer", "no indexer is turned on", 0],
    ["error", "the search failed", 0],
    ["nothing_fit", "nothing found yet", 0],
  ] as const)("puts a %s search in words", async (outcome, words, releases) => {
    wantedMovie({
      at: hoursAgo(1),
      releases,
      outcome,
      reasons: [],
      upgrade: false,
    });
    const card = await openMovie();

    expect(
      await card.findByText(`Last search 1 h ago · ${words}`),
    ).toBeInTheDocument();
  });

  it("searches from the card", async () => {
    wantedMovie(none);
    const searched: string[] = [];
    server.use(
      on(
        searchVersion,
        ({ params, response }) => (
          searched.push(String(versionNumber(params))),
          response(202).json({ search_id: "search-1" })
        ),
      ),
    );
    const card = await openMovie();

    await userEvent.click(
      await card.findByRole("button", { name: "Search Now" }),
    );

    await waitFor(() => expect(searched).toHaveLength(1));
  });

  it("shows nothing of a search for a Version that has a file", async () => {
    const r = row(1, "Paddington", "Paddington", {
      slots: {
        hd: {
          version_id: 11,
          profile: "hd-primary",
          state: "filled",
          long_missing: false,
        },
        uhd: null,
      },
    });
    fakeLibrary([r]);
    const card = await openMovie();

    await card.findByText(/BluRay|Have/);
    expect(card.queryByText(/^Last search/)).not.toBeInTheDocument();
    expect(
      card.queryByRole("button", { name: "Search Now" }),
    ).not.toBeInTheDocument();
  });

  it("puts the same line under a Series Version’s state while it has Wanted episodes", async () => {
    fakeSeries();
    const r = seriesRow(5, "Breaking Bad");
    server.use(
      on(getTitle, ({ response }) => {
        const d = detail(r, { kind: "series", tvdb_id: 81189 });
        return response(200).json({
          ...d,
          versions: mapVersions(d.versions, (v) => ({
            ...v,
            state: "wanted",
            coverage: {
              episodes: 9,
              filled: 7,
              wanted: 2,
              long_missing: 0,
              unmonitored: 0,
              downloading: 0,
              downloading_long_missing: 0,
              size: 0,
            },
            last_search: { ...none, releases: 20, reasons: [], upgrade: false },
          })),
        });
      }),
    );
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const head = within(await screen.findByRole("listitem", { name: "HD" }));

    expect(await head.findByText(/^2 Wanted/)).toBeInTheDocument();
    expect(head.getByText(/^Last search 2 h ago/)).toHaveTextContent(
      "Last search 2 h ago · 20 releases, none fit the Profile",
    );
  });
});
