import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, test } from "bun:test";
import { listReleases } from "@contract/acquire.ts";
import { getSpace } from "@contract/space.ts";
import { App } from "../App";
import type { Release } from "../api/grabs";
import { releaseList, releaseOf } from "../test/grabs";
import { server } from "../test/server";
import { on } from "../test/v2";
import { verdict } from "./Usenet";

const now = Date.parse("2030-01-01T00:00:00Z");
const gb = 1024 ** 3;
const release = (name: string, over: Partial<Release> = {}) =>
  releaseOf(name, name, {
    size: 8 * gb,
    published_at: "2029-11-22T00:00:00Z",
    ...over,
  });
const rejected = (code: string) => ({
  rejections: [{ code, overridable: true, message: "" }],
});
const failures = [
  { indexer_id: 2, indexer: "Beta", code: "unavailable", message: "down" },
];
const pack = { season: 2, episodes: [], pack: true };
const said = (
  items: Release[],
  season: number | null = null,
  failed: typeof failures = [],
) => verdict(releaseList({ items, failures: failed }), season, now).text;

describe("what Check Usenet says", () => {
  test("of a Movie: how many, the newest and the largest", () => {
    expect(said([release("a")])).toBe("1 Release found, 40 days old, 8 GB.");
    expect(
      said([
        release("a"),
        release("b", { size: 18 * gb, published_at: "2026-01-01T00:00:00Z" }),
        release("c", { size: 0, published_at: null }),
      ]),
    ).toBe("3 Releases found, newest 40 days old, largest 18 GB.");
  });

  test("counts what the Profile turns down, and nothing that is something else or cannot be had", () => {
    for (const code of ["quality", "language", "below_min_score", "size"])
      expect(said([release("a", rejected(code))])).toStartWith("1 Release");
    for (const code of ["alias_only", "year_outside_run", "blocklisted"])
      expect(said([release("a", rejected(code))])).toBe("Nothing found.");
    for (const fits of ["other_slot", "none"] as const)
      expect(said([release("a", { fits })])).toBe("Nothing found.");
  });

  test("of a season: only whole ones count", () => {
    const episode = release("e", { season: 2, episodes: [1], pack: false });
    const several = release("s", { ...pack, season: 1 });
    expect(said([release("p", pack), episode, several], 2)).toBe(
      "1 Release found, 40 days old, 8 GB.",
    );
    expect(said([episode, several], 2)).toBe(
      "No Release of the whole season found, only single episodes or parts of it (1 Release) and packs of several seasons that may not hold it (1 Release).",
    );
    for (const name of [
      "Dark.S02.Extras.1080p",
      "Dark_S02_EXTRAS_1080p",
      "Dark.S.02__EXTRAS.1080p",
      "Dark.S02.1080p.EXTRAS.BluRay",
      "Dark.Saison.02.SUBPACK.1080p",
    ])
      expect(said([release(name, pack)], 2)).toBe("Nothing found.");
    expect(said([release("Extras.S02.1080p", pack)], 2)).toStartWith("1 Rel");
  });

  test("never that nothing was found when an indexer did not answer", () => {
    expect(said([], null, failures)).toBe(
      "Not known: not every indexer answered (Beta).",
    );
    expect(said([release("a")], null, failures)).toBe(
      "1 Release found, 40 days old, 8 GB. Not every indexer answered (Beta).",
    );
    expect(verdict({ ...releaseList(), indexers_asked: 0 }, null).text).toBe(
      "Not known: no indexer was asked.",
    );
  });
});

afterEach(() => history.replaceState(null, "", "/"));

it("asks only when pressed, for the row's own Version, and ticks nothing", async () => {
  const asked: string[] = [];
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  server.use(
    on(getSpace, ({ response }) =>
      response(200).json({
        state: "ready",
        history_since: "2025-01-01T00:00:00Z",
        unread_servers: [],
        unidentified_plays: 0,
        watch_ahead: false,
        proposals: [
          {
            title_id: 2,
            season: 1,
            copy: "uhd",
            title: "Dark",
            year: 2017,
            watched: "never",
            size: 2048,
            files: 1,
            last_played_at: null,
            arrived_at: "2025-02-01T00:00:00Z",
            released_on: null,
            after_first: false,
          },
        ],
        trash: [],
        trash_size: 0,
        kept: [],
      }),
    ),
    on(listReleases, async ({ params, request, response }) => {
      asked.push(
        `${params.id} ${params.resolution} ${new URL(request.url).search}`,
      );
      await held;
      return response(200).json(
        releaseList({ items: [release("p", { ...pack, season: 1 })] }),
      );
    }),
  );
  history.replaceState(null, "", "/space");
  render(<App client={new QueryClient()} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /^Dark/ }));
  const button = await screen.findByRole("button", {
    name: "Check Usenet for Dark (2017), season 1, 4K Version",
  });
  expect(asked).toEqual([]);
  button.focus();
  await user.keyboard("{Enter}");
  await screen.findByText("Searching your indexers");
  await user.keyboard("{Enter}");
  answer();
  await screen.findByText(/^4K: 1 Release found/);
  screen.getByText(/may no longer be complete/);
  expect(asked).toEqual(["2 uhd ?season=1"]);
  expect(button).toHaveFocus();
  expect(
    screen.getByRole("checkbox", { name: /^Delete Dark/ }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("button", { name: /^Delete 0 items/ }),
  ).toBeDisabled();
});
