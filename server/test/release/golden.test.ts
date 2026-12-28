// What the pinned Radarr and Sonarr answered at /api/v3/parse, replayed field for field.
import { describe, expect, test } from "bun:test";
import {
  isAbsoluteNumbering,
  isDaily,
  isPossibleSceneSeasonSpecial,
  isPossibleSpecialEpisode,
  parse,
  seriesReleaseType,
} from "../../src/release/index.ts";
import { read } from "./fixtures.ts";

const SONARR_SOURCES: Record<string, string> = {
  television: "tv",
  televisionRaw: "tvraw",
  web: "webdl",
  webRip: "webrip",
  blurayRaw: "blurayraw",
};

async function replay(
  file: string,
  fields: (
    got: NonNullable<ReturnType<typeof parse>>,
    want: any,
  ) => [string, unknown, unknown][],
  kind: "movie" | "series",
) {
  const { cases, ...pins } = await read(`golden/${file}`);
  // Recorded from the versions the parser is ported from (testdata/README.md).
  expect((pins.radarr ?? pins.sonarr).commit).toBe(
    kind === "movie"
      ? "54cbbe05d976ac053744012f8b48d44e384e2d41"
      : "cab419ade8ac7fcab5bf80394ee492abd35d5f5a",
  );
  expect(cases.length).toBeGreaterThanOrEqual(kind === "movie" ? 500 : 1000);
  const failures: unknown[] = [];
  for (const { title, parsed: want } of cases) {
    const got = parse(title, kind);
    if (!want || !got) {
      if (!!want !== !!got) failures.push({ title, parsed: !!got });
      continue;
    }
    for (const [field, a, b] of fields(got, want))
      if (!Bun.deepEquals(a, b))
        failures.push({ title, field, got: a, want: b });
  }
  expect(failures).toEqual([]);
}

describe("parity", () => {
  test("with Radarr", () =>
    replay(
      "radarr-parse.json",
      (got, want) => [
        ["titles", got.titles, want.movieTitles],
        ...["originalTitle", "releaseTitle", "simpleReleaseTitle"].map(
          (k): [string, unknown, unknown] => [
            k,
            got[k as "releaseTitle"],
            want[k],
          ],
        ),
        ...[
          "releaseGroup",
          "releaseHash",
          "edition",
          "imdbId",
          "hardcodedSubs",
        ].map((k): [string, unknown, unknown] => [
          k,
          got[k as "edition"] ?? "",
          want[k] ?? "",
        ]),
        ["year", got.year ?? 0, want.year],
        ["tmdbId", got.tmdbId ?? 0, want.tmdbId ?? 0],
        [
          "quality",
          got.quality.quality,
          { modifier: "none", resolution: 0, ...want.quality.quality },
        ],
        ["revision", got.quality.revision, want.quality.revision],
        ["languages", got.languages, want.languages],
      ],
      "movie",
    ));

  test("with Sonarr", () =>
    replay(
      "sonarr-parse.json",
      (got, want) => {
        const s = got.series!;
        const info = want.seriesTitleInfo;
        const q = want.quality.quality;
        const flags: [string, string][] = [
          ["fullSeason", "fullSeason"],
          ["partialSeason", "isPartialSeason"],
          ["multiSeason", "isMultiSeason"],
          ["seasonExtra", "isSeasonExtra"],
          ["splitEpisode", "isSplitEpisode"],
          ["miniSeries", "isMiniSeries"],
          ["special", "special"],
        ];
        return [
          ["title", got.titles[0] ?? "", want.seriesTitle ?? ""],
          [
            "titleWithoutYear",
            s.titleWithoutYear ?? "",
            info.titleWithoutYear ?? "",
          ],
          ["year", got.year ?? 0, info.year ?? 0],
          ["allTitles", s.allTitles ?? [], info.allTitles ?? []],
          ["releaseTitle", got.releaseTitle, want.releaseTitle],
          [
            "quality",
            [
              got.quality.quality.id,
              got.quality.quality.name,
              got.quality.quality.source,
              got.quality.quality.resolution,
            ],
            [
              q.id,
              q.name,
              SONARR_SOURCES[q.source] ?? q.source,
              q.resolution ?? 0,
            ],
          ],
          ["revision", got.quality.revision, want.quality.revision],
          ["season", s.season, want.seasonNumber],
          ["episodes", s.episodes ?? [], want.episodeNumbers ?? []],
          [
            "absolute",
            s.absoluteEpisodes ?? [],
            want.absoluteEpisodeNumbers ?? [],
          ],
          [
            "specialAbsolute",
            s.specialAbsoluteEpisodes?.length ?? 0,
            want.specialAbsoluteEpisodeNumbers?.length ?? 0,
          ],
          ["airDate", s.airDate ?? "", want.airDate ?? ""],
          ["dailyPart", s.dailyPart ?? 0, want.dailyPart ?? 0],
          [
            "languages",
            got.languages.map((l) => l.name),
            want.languages.map((l: any) => l.name),
          ],
          ...flags.map(([ours, theirs]): [string, unknown, unknown] => [
            ours,
            !!s[ours as "special"],
            !!want[theirs],
          ]),
          ["releaseGroup", got.releaseGroup ?? "", want.releaseGroup ?? ""],
          ["releaseHash", got.releaseHash ?? "", want.releaseHash ?? ""],
          ["seasonPart", s.seasonPart ?? 0, want.seasonPart ?? 0],
          ["releaseTokens", s.releaseTokens ?? "", want.releaseTokens ?? ""],
          ["isDaily", isDaily(got), want.isDaily],
          [
            "isAbsoluteNumbering",
            isAbsoluteNumbering(got),
            want.isAbsoluteNumbering,
          ],
          [
            "isPossibleSpecialEpisode",
            isPossibleSpecialEpisode(got),
            want.isPossibleSpecialEpisode,
          ],
          [
            "isPossibleSceneSeasonSpecial",
            isPossibleSceneSeasonSpecial(got),
            want.isPossibleSceneSeasonSpecial,
          ],
          ["releaseType", seriesReleaseType(s), want.releaseType],
        ];
      },
      "series",
    ));
});
