// Sonarr's parser suites. Skipped: anime absolute
// episode numbering, which Kestrel does not support, and subtitle file names.
import { describe, expect, test } from "bun:test";
import { lang, parseLanguagesSeries } from "../../src/release/language.ts";
import {
  cleanSeriesTitle,
  isPossibleSpecialEpisode,
  normalizeEpisodeTitle,
  parsePath,
} from "../../src/release/index.ts";
import { parseQuality } from "../../src/release/quality.ts";
import { parseSeries, releaseGroupSeries } from "../../src/release/series.ts";
import type { ParsedRelease } from "../../src/release/types.ts";
import { type Case, type Check, fixture, has, osAgnostic } from "./fixtures.ts";

const quality = (name: string) => parseQuality("series", name);
const path = (p: string) => parsePath(osAgnostic(p), "series");

/** season, episodes and the flags a test looks at, with what Go's zero values would be */
const fields = (
  p: ParsedRelease | null,
  want: Record<string, unknown>,
): ReturnType<Check> => {
  const s = p?.series;
  const got: Record<string, unknown> = {
    title: p?.titles[0],
    year: p?.year ?? 0,
    season: s?.season,
    episodes: s?.episodes ?? [],
    absolute: s?.absoluteEpisodes ?? [],
    airDate: s?.airDate ?? "",
    dailyPart: s?.dailyPart ?? 0,
    fullSeason: !!s?.fullSeason,
    partialSeason: !!s?.partialSeason,
    seasonPart: s?.seasonPart ?? 0,
    multiSeason: !!s?.multiSeason,
    seasonExtra: !!s?.seasonExtra,
    special: !!s?.special,
    splitEpisode: !!s?.splitEpisode,
    titleWithoutYear: s?.titleWithoutYear ?? "",
  };
  return Object.entries(want).map(([k, v]) => [k, got[k], v]);
};

const single =
  (extra: Record<string, unknown>): Check =>
  ({ args }) =>
    fields(parseSeries(args[0]), {
      title: args[1],
      season: args[2],
      episodes: [args[3]],
      absolute: [],
      fullSeason: false,
      ...extra,
    });
await fixture("sonarr", "SingleEpisodeParserFixture", {
  should_parse_single_episode: single({}),
  should_parse_japanese_variety_show_format: single({}),
  should_parse_decimal_number_as_special: single({ special: true }),
  should_parse_split_episode: single({ splitEpisode: true }),
});

await fixture("sonarr", "MultiEpisodeParserFixture", {
  should_parse_multiple_episodes: ({ args }) =>
    fields(parseSeries(args[0]), {
      title: args[1],
      season: args[2],
      episodes: args[3],
      absolute: [],
      fullSeason: false,
    }),
});

const pack =
  (extra: (args: any[]) => Record<string, unknown>): Check =>
  ({ args }) =>
    fields(parseSeries(args[0]), {
      title: args[1],
      season: args[2],
      episodes: [],
      absolute: [],
      ...extra(args),
    });
await fixture("sonarr", "SeasonParserFixture", {
  should_parse_full_season_release: pack(() => ({ fullSeason: true })),
  should_parse_season_extras: pack(() => ({
    fullSeason: true,
    seasonExtra: true,
  })),
  should_parse_season_subpack: pack(() => ({
    fullSeason: true,
    seasonExtra: true,
  })),
  should_parse_partial_season_release: pack((args) => ({
    fullSeason: false,
    partialSeason: true,
    seasonPart: args[3],
  })),
  should_parse_multi_season_release: pack(() => ({
    fullSeason: true,
    partialSeason: false,
    multiSeason: true,
  })),
});

const day = (year: number, month: number, date: number) =>
  new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
const daily =
  (withPart: boolean): Check =>
  ({ args }) =>
    fields(parseSeries(args[0]), {
      title: args[1],
      airDate: day(args[2], args[3], args[4]),
      episodes: [],
      absolute: [],
      fullSeason: false,
      ...(withPart ? { dailyPart: args[5] } : {}),
    });
const unparseable = (name: string): ReturnType<Check> => [
  ["parsed", parseSeries(name)?.series ?? null, null],
];
const expand = (name: string, year: string, month: string, date: string) =>
  name.replace("{year}", year).replace("{month}", month).replace("{day}", date);
const soon = () =>
  new Date(Date.now() + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10)
    .split("-") as [string, string, string];
await fixture("sonarr", "DailyEpisodeParserFixture", {
  should_parse_daily_episode: daily(false),
  should_parse_daily_episode_with_multiple_parts: daily(true),
  should_not_accept_ancient_daily_series: ({ args }) =>
    unparseable(expand(args[0], "1950", "10", "14")),
  should_not_accept_future_dates: ({ args }) =>
    unparseable(expand(args[0], ...soon())),
  should_not_parse_ambiguous_daily_episode: ({ args }) => unparseable(args[0]),
});

const mini: Check = ({ args }) =>
  fields(parseSeries(args[0]), {
    title: args[1],
    season: 1,
    episodes: [args[2]],
    absolute: [],
    fullSeason: false,
  });
await fixture("sonarr", "MiniSeriesEpisodeParserFixture", {
  should_parse_mini_series_episode: mini,
  should_parse_korean_series_episode: mini,
});

await fixture("sonarr", "PathParserFixture", {
  should_parse_from_path: ({ args }) =>
    fields(path(args[0]), {
      season: args[1],
      episodes: [args[2]],
      absolute: [],
      fullSeason: false,
    }),
  should_parse_multi_episode_from_path: ({ args }) =>
    fields(path(args[0]), {
      title: args[1],
      season: args[2],
      episodes: args[3],
      absolute: [],
      fullSeason: false,
    }),
});

const seriesName = (name: string) =>
  parseSeries(name)?.titles[0] ?? cleanSeriesTitle(name);
await fixture("sonarr", "ParserFixture", {
  should_parse_series_name: ({ args }) => [
    ["name", cleanSeriesTitle(seriesName(args[0])), cleanSeriesTitle(args[1])],
  ],
  should_parse_series_title_info: ({ args }) =>
    fields(parseSeries(args[0]), {
      titleWithoutYear: args[1],
      year: args[2] ?? 0,
    }),
  // only that it does not throw
  should_clean_up_invalid_path_characters: ({ args }) => (
    parseSeries(args[0]),
    []
  ),
  should_remove_request_info_from_title: ({ args }) =>
    fields(parseSeries(args[0]), { title: args[1] }),
  should_parse_quality_from_extension: ({ args }) => {
    const q = parseSeries(args[0])?.quality;
    return [
      ["known", q?.quality.name !== "Unknown", true],
      ["source detection", q?.sourceDetection, "extension"],
      ["resolution detection", q?.resolutionDetection, "extension"],
    ];
  },
  should_parse_releasetitle: ({ args }) => [
    ["release title", parseSeries(args[0])?.releaseTitle, args[1]],
  ],
  should_parse_multiple_series_titles: ({ args }) => [
    [
      "all titles",
      parseSeries(args[0])?.series?.allTitles?.toSorted(),
      args.slice(1).toSorted(),
    ],
  ],
  should_parse_language_after_parsing_title: ({ args }) => [
    [
      "languages",
      parseSeries(args[0])?.languages.map((l) => l.name),
      [args[1]],
    ],
  ],
});

const same = (got: { id: number; name: string }[], wanted: string[]) =>
  got.length === wanted.length && has(got, wanted.map(language));
const language = (name: string) =>
  name === "Original" ? { id: -2 } : lang(name);
const exactly =
  (...wanted: string[]): Check =>
  ({ args }) => {
    const got = parseLanguagesSeries(args[0]);
    return [["languages", same(got, wanted) || got, true]];
  };
/** upstream runs ParseTitle for these */
const viaTitle =
  (...wanted: string[]): Check =>
  ({ args }) => {
    const got = parseSeries(args[0])?.languages ?? [];
    return [["languages", same(got, wanted) || got, true]];
  };
const contains =
  "unknown english french spanish german italian danish dutch japanese icelandic chinese korean latvian russian polish vietnamese swedish norwegian finnish turkish portuguese flemish greek hungarian hebrew lithuanian czech arabic hindi bulgarian malayalam ukrainian slovak thai romanian catalan";
const containing =
  (...wanted: string[]): Check =>
  ({ args }) => {
    const got = parseLanguagesSeries(args[0]);
    return [["contains", has(got, wanted.map(language)) || got, true]];
  };
await fixture(
  "sonarr",
  "LanguageParserFixture",
  {
    ...Object.fromEntries(
      contains
        .split(" ")
        .map((w) => [
          `should_parse_language_${w}`,
          containing(w[0]!.toUpperCase() + w.slice(1)),
        ]),
    ),
    should_parse_language_portuguese_brazil: containing("Portuguese (Brazil)"),
    should_parse_language_spanish_latino: containing("Spanish (Latino)"),
    should_parse_hindi_and_english: exactly("Hindi", "English"),
    should_parse_spanish_and_catalan: exactly("Spanish", "Catalan"),
    should_parse_english_spanish_and_catalan: exactly(
      "English",
      "Spanish",
      "Catalan",
    ),
    should_add_original_language_to_german_release_with_dl_tag: viaTitle(
      "German",
      "Original",
    ),
    should_not_add_original_language_to_german_release_when_title_contains_web_dl:
      viaTitle("German"),
    should_add_original_language_and_english_to_german_release_with_ml_tag:
      viaTitle("German", "Original", "English"),
    should_parse_original_title_from_release_name: viaTitle("Original"),
    should_parse_english_and_ukranian: viaTitle("Ukrainian", "English"),
    should_parse_turkish_and_ukranian: viaTitle("Ukrainian", "Turkish"),
  },
  [
    "should_parse_subtitle_language_english",
    "should_parse_subtitle_language_unknown",
    "should_parse_title_and_tags",
    "should_not_parse_false_title",
  ],
);

// method: the quality's name in Sonarr's table
const qualityMethods: Record<string, string> = {
  sdtv: "SDTV",
  dvd: "DVD",
  webdl480p: "WEBDL-480p",
  bluray480p: "Bluray-480p",
  webrip480p: "WEBRip-480p",
  bluray576p: "Bluray-576p",
  hdtv720p: "HDTV-720p",
  hdtv1080p: "HDTV-1080p",
  hdtv2160p: "HDTV-2160p",
  webdl720p: "WEBDL-720p",
  webrip720p: "WEBRip-720p",
  webdl1080p: "WEBDL-1080p",
  webrip1080p: "WEBRip-1080p",
  webdl2160p: "WEBDL-2160p",
  webrip2160p: "WEBRip-2160p",
  bluray720p: "Bluray-720p",
  bluray1080p: "Bluray-1080p",
  bluray1080p_remux: "Bluray-1080p Remux",
  bluray2160p: "Bluray-2160p",
  bluray2160p_remux: "Bluray-2160p Remux",
  raw: "Raw-HD",
};
/** "Quality.Bluray1080pRemux" is "Bluray-1080p Remux" */
const ident = ({ ident }: { ident: string }) =>
  Object.values(qualityMethods).find(
    (n) =>
      n.replaceAll("-", "").replaceAll(" ", "").toLowerCase() ===
      ident.slice("Quality.".length).toLowerCase(),
  );
const verify = (
  name: string,
  want: string | undefined,
  proper: boolean,
): ReturnType<Check> => {
  const got = quality(name);
  return [
    ["quality", got.quality.name, want],
    ["version", got.revision.version, proper ? 2 : 1],
  ];
};
const detection =
  (source: string, resolution: string): Check =>
  ({ args }) => {
    const got = quality(args[0]);
    return [
      ["source detection", got.sourceDetection, source],
      ["resolution detection", got.resolutionDetection, resolution],
    ];
  };
await fixture("sonarr", "QualityParserFixture", {
  ...Object.fromEntries(
    Object.entries(qualityMethods).map(([m, name]) => [
      `should_parse_${m}_quality`,
      (({ args }: Case) => verify(args[0], name, args[1])) as Check,
    ]),
  ),
  quality_parse: ({ args }) => verify(args[0], "Unknown", args[1]),
  parsing_our_own_quality_enum_name: ({ args }) => [
    [
      "quality",
      quality(`My series S01E01 [${ident(args[0])}]`).quality.name,
      ident(args[0]),
    ],
  ],
  should_parse_quality_from_other_source: ({ args }) =>
    ["-", ".", " ", "_"].flatMap((sep) =>
      verify(
        `My series S01E01 ${args[0].replaceAll(" ", sep)}`,
        ident(args[1]),
        false,
      ),
    ),
  should_parse_full_quality_from_name: detection("name", "name"),
  should_parse_resolution_from_name: detection("unknown", "name"),
  should_parse_source_from_name: detection("name", "unknown"),
  should_parse_quality_from_extension: detection("extension", "extension"),
  should_parse_resolution_from_name_and_source_from_extension: detection(
    "extension",
    "name",
  ),
  should_be_able_to_parse_repack: ({ args }) => {
    const { revision } = quality(args[0]);
    return [
      ["version", revision.version, args[2]],
      ["repack", revision.isRepack, args[1]],
    ];
  },
  should_be_able_to_parse_anime_version: ({ args }) => [
    ["version", quality(args[0]).revision.version, args[1]],
  ],
});

await fixture("sonarr", "ExtendedQualityParserRegex", {
  should_parse_reality_from_title: ({ args }) => [
    ["real", quality(args[0]).revision.real, args[1]],
  ],
  should_parse_version_from_title: ({ args }) => [
    ["version", quality(args[0]).revision.version, args[1]],
  ],
});
await fixture("sonarr", "AnimeVersionFixture", {
  should_be_able_to_parse_repack: ({ args }) => [
    ["version", quality(args[0]).revision.version, args[1]],
  ],
});

const group: Check = ({ args }) => [
  ["group", releaseGroupSeries(args[0]), args[1] ?? ""],
];
await fixture("sonarr", "ReleaseGroupParserFixture", {
  should_parse_release_group: group,
  should_parse_exception_release_group: group,
  should_not_include_language_in_release_group: group,
  should_not_include_repost_in_release_group: group,
  should_parse_anime_release_groups: group,
  should_not_parse_anime_hash_as_release_group: ({ args }) => [
    ["group", releaseGroupSeries(args[0]), ""],
  ],
});

await fixture("sonarr", "AnimeMetadataParserFixture", {
  should_parse_releasegroup_and_hash: ({ args }) => {
    const p = parseSeries(args[0]);
    return [
      ["group", p?.releaseGroup, args[1]],
      ["hash", p?.releaseHash ?? "", args[2]],
    ];
  },
  should_parse_release_hashes_with_10b_or_8b: ({ args }) => [
    ["hash", parseSeries(args[0])?.releaseHash, args[1]],
  ],
});

const forms = (formats: string[], word: string, want: string) =>
  formats.map((f): [string, unknown, unknown] => [
    f,
    cleanSeriesTitle(f.replace("{0}", word)),
    want,
  ]);
const clean: Check = ({ args }) => [
  ["clean", cleanSeriesTitle(args[0]), args[1]],
];
const middle = ["word.{0}.word", "word {0} word", "word-{0}-word"];
await fixture("sonarr", "NormalizeSeriesTitleFixture", {
  should_normalize_series_title: clean,
  should_remove_special_characters_and_casing: clean,
  should_not_remove_from_the_beginning_of_the_title: clean,
  should_replace_percent_sign_with_percent_following_numbers: clean,
  should_remove_common_words_from_middle_of_title: ({ args }) =>
    forms(middle, args[0], "wordword"),
  should_not_remove_common_words_from_end_of_title: ({ args }) =>
    forms(
      ["word.word.{0}", "word-word-{0}", "word-word {0}"],
      args[0],
      `wordword${args[0].toLowerCase()}`,
    ),
  should_not_remove_common_words_in_the_middle_of_word: ({ args }) =>
    forms(
      [
        "word.{0}word",
        "word {0}word",
        "word-{0}word",
        "word{0}.word",
        "word{0}-word",
      ],
      args[0],
      `word${args[0].toLowerCase()}word`,
    ),
  should_not_clean_word_from_beginning_of_string: ({ args }) =>
    forms(
      ["{0}.word.word", "{0}-word-word", "{0} word word"],
      args[0],
      `${args[0]}wordword`,
    ),
});

await fixture("sonarr", "NormalizeEpisodeTitleFixture", {
  should_normalize_episode_title: ({ args }) => [
    ["title", normalizeEpisodeTitle(args[0]), args[1]],
  ],
});

const special =
  (want: boolean): Check =>
  ({ args }) => {
    const p = parseSeries(args[0]);
    return [["special", p && isPossibleSpecialEpisode(p), want]];
  };
await fixture("sonarr", "IsPossibleSpecialEpisodeFixture", {
  IsPossibleSpecialEpisode_should_be_true: special(true),
  IsPossibleSpecialEpisode_should_be_true_if_e00_special: special(true),
  IsPossibleSpecialEpisode_should_be_false_for_Special_in_title: special(false),
});

describe("the rows upstream writes by hand", () => {
  test("a date far in the future is no episode", () => {
    expect(
      parseSeries(`${soon().join(".")} - A Talk Show - HD TV.mkv`),
    ).toBeNull();
  });
  test("a season folder is no release", () =>
    expect(parseSeries("Season 3")).toBeNull());
  test("titles", () => {
    expect(cleanSeriesTitle("Seriàes")).toBe("seriaes");
    expect(cleanSeriesTitle("Series Title A")).toBe("seriestitlea");
    for (const f of middle)
      expect(cleanSeriesTitle(f.replace("{0}", "a"))).toBe("wordword");
  });
  test("the group of a path", () => {
    expect(
      path(
        "C:\\Test\\Doctor.Series.2005.s01e01.internal.bdrip.x264-archivist.mkv",
      )?.releaseGroup,
    ).toBe("archivist");
  });
});

await fixture("sonarr", "HashedReleaseFixture", {
  should_properly_parse_hashed_releases: ({ args }) => {
    const p = path(args[0]);
    return [
      ["title", p?.titles[0], args[1]],
      ["quality", p?.quality.quality.name, ident(args[2])],
      ["group", p?.releaseGroup ?? "", args[3] ?? ""],
    ];
  },
});

const crap: Check = ({ args }) => unparseable(args[0]);
const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
await fixture("sonarr", "CrapParserFixture", {
  should_not_parse_crap: crap,
  should_not_parse_file_name_without_proper_spacing: crap,
  should_not_parse_invalid_release_name: crap,
  should_not_parse_special_with_part_number: crap,
  should_not_parse_random: ({ args }) =>
    Array.from({ length: 500 }, (_, n) => {
      // fixed bytes, so a failure repeats
      const name = Array.from(
        { length: args[0] },
        (_, i) => CHARS[Bun.hash.crc32(`${n}:${i}`) % CHARS.length],
      ).join("");
      return [name, parseSeries(name)?.titles ?? null, null];
    }),
  should_parse_unknown_formats_without_error: ({ args }) => [
    ["parsed", !!parseSeries(args[0]), true],
  ],
});

test("an md5 is no release", () => {
  let hash = "CRAPPY TEST SEED";
  for (let i = 0; i < 100; i++) {
    hash = new Bun.CryptoHasher("md5").update(hash).digest("hex").toUpperCase();
    expect(parseSeries(hash)).toBeNull();
  }
});

test("the year of a series title", () => {
  const plain = parseSeries("Series.Title.S01E01.pilot.720p.hdtv")!;
  expect([plain.year ?? 0, plain.series!.titleWithoutYear]).toEqual([
    0,
    plain.titles[0]!,
  ]);
  const dated = parseSeries("Series.Title.2004.S01E01.pilot.720p.hdtv")!;
  expect([dated.year, dated.titles[0], dated.series!.titleWithoutYear]).toEqual(
    [2004, "Series Title 2004", "Series Title"],
  );
});
