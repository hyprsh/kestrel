import { describe, expect, test } from "bun:test";
import {
  type Candidate,
  decide,
  type Held,
  type Input,
  rejections,
  type Unit,
} from "../../src/acquire/decide.ts";
import { parse } from "../../src/release/index.ts";
import type { Verdict } from "../../src/scoring/evaluate.ts";

const verdict = (
  score: number,
  rejected: Verdict["rejections"] = [],
): Verdict => ({
  accepted: !rejected.length,
  score,
  minScore: 0,
  matched: [],
  languages: [],
  rejections: rejected,
});

function movie(
  guid: string,
  score: number,
  extra: Partial<Candidate> = {},
): Candidate {
  return {
    guid,
    indexerId: 1,
    parsed: parse("Some.Movie.2024.1080p.WEB-DL.x264-GRP", "movie")!,
    classKnown: true,
    verdicts: { hd: verdict(score) },
    publishedAt: 0,
    size: 1,
    indexerPriority: 1,
    ...extra,
  };
}

const series = (name: string, score: number, extra: Partial<Candidate> = {}) =>
  movie(name, score, { parsed: parse(name, "series")!, ...extra });

const wantMovie = (held: Held | null = null): Input["versions"] => [
  { resolution: "hd", units: [{ season: 0, episode: 0, held }] },
];
const picked = (input: Input) => decide(input).map((p) => p.candidate.guid);
const episodes = (...held: (Held | null)[]): Unit[] =>
  held.map((h, i) => ({ season: 1, episode: i + 1, held: h }));
const have = (score: number, extra: Partial<Held> = {}): Held => ({
  fits: true,
  score,
  ...extra,
});

describe("Movies", () => {
  test("the highest Score wins, then indexer priority, the newer post and the larger size", () => {
    const first = (...candidates: Candidate[]) =>
      picked({ versions: wantMovie(), candidates });
    expect(
      first(movie("low", 1), movie("high", 2, { indexerPriority: 9 })),
    ).toEqual(["high"]);
    expect(
      first(
        movie("b", 1, { indexerPriority: 2, publishedAt: 9, size: 9 }),
        movie("a", 1),
      ),
    ).toEqual(["a"]);
    expect(
      first(movie("old", 1, { size: 9 }), movie("new", 1, { publishedAt: 1 })),
    ).toEqual(["new"]);
    expect(first(movie("small", 1), movie("large", 1, { size: 2 }))).toEqual([
      "large",
    ]);
  });

  test("rejected, paused and other-resolution Releases are not planned", () => {
    const other = movie("uhd", 9, {
      verdicts: { hd: verdict(9, ["resolution"]) },
    });
    const paused = movie("paused", 9, { indexerGrabsPaused: true });
    const rejected = movie("bad", 9, {
      verdicts: { hd: verdict(9, ["language"]) },
    });
    expect(
      picked({ versions: wantMovie(), candidates: [other, paused, rejected] }),
    ).toEqual([]);
    expect(rejections("hd", other)).toEqual(["other_resolution"]);
    expect(rejections("hd", rejected)).toEqual(["language"]);
  });

  test("an Upgrade needs a higher Score, unless the file is a misfit or from an Original Offer", () => {
    const with_ = (held: Held, score: number) =>
      picked({ versions: wantMovie(held), candidates: [movie("new", score)] });
    expect(with_(have(5), 5)).toEqual([]);
    expect(with_(have(5), 6)).toEqual(["new"]);
    expect(with_(have(5, { fits: false }), 0)).toEqual(["new"]);
    expect(with_(have(5, { original: true }), 0)).toEqual(["new"]);
    expect(with_(have(5, { done: true }), 100)).toEqual([]);
    expect(with_(have(5, { done: true, original: true }), 0)).toEqual(["new"]);
  });
});

describe("Series", () => {
  const run = (units: Unit[], candidates: Candidate[], finished = true) =>
    decide({
      versions: [{ resolution: "hd", units }],
      candidates,
      seasonsFinished: new Set(finished ? [1] : []),
    }).map((p) => [p.candidate.guid, p.covers.map((c) => c.episode)]);

  const pack = series("Show.S01.1080p.WEB-DL", 5);
  const e1 = series("Show.S01E01.1080p.WEB-DL", 3);
  const e2 = series("Show.S01E02.1080p.WEB-DL", 9);

  test("a finished season takes the pack unless an episode scores higher", () => {
    expect(run(episodes(null, null), [pack, e1])).toEqual([
      [pack.guid, [1, 2]],
    ]);
    expect(run(episodes(null, null), [pack, e1, e2])).toEqual([
      [e1.guid, [1]],
      [e2.guid, [2]],
    ]);
  });

  test("a season still airing takes a pack only when no single episode can be had", () => {
    expect(run(episodes(null, null), [pack, e1], false)).toEqual([
      [e1.guid, [1]],
    ]);
    expect(run(episodes(null, null), [pack], false)).toEqual([
      [pack.guid, [1, 2]],
    ]);
  });

  test("a pack never downgrades, and fills what is missing around files it leaves", () => {
    expect(run(episodes(have(9), have(1)), [pack])).toEqual([]);
    expect(run(episodes(have(9), null), [pack])).toEqual([[pack.guid, [2]]]);
    expect(run(episodes(have(5), have(1)), [pack])).toEqual([[pack.guid, [2]]]);
  });

  test("an unlisted episode takes only a Release naming it that qualifies", () => {
    const units: Unit[] = [
      { season: 1, episode: 1, held: null },
      { season: 1, episode: 2, held: null, unlisted: true },
    ];
    expect(run(units, [pack])).toEqual([[pack.guid, [1]]]);
    expect(run(units, [e2])).toEqual([[e2.guid, [2]]]);
    expect(run(units, [{ ...e2, unqualified: true }])).toEqual([]);
  });
});
