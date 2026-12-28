// Radarr's parser suites. Skipped everywhere: the
// subtitle file name tests, since sidecar subtitles are not release names.
import { describe, expect, test } from "bun:test";
import { lang, parseLanguages } from "../../src/release/language.ts";
import {
  cleanMovieTitle,
  normalizeImdbId,
  parsePath,
} from "../../src/release/index.ts";
import { parseMovie, releaseGroup } from "../../src/release/movie.ts";
import { parseQuality } from "../../src/release/quality.ts";
import { type Case, type Check, fixture, has, osAgnostic } from "./fixtures.ts";

const movie = (title: string, folder = false) => parseMovie(title, folder);
const title = (p: ReturnType<typeof movie>) => p?.titles[0];
const quality = (name: string) => parseQuality("movie", name);

await fixture("radarr", "ParserFixture", {
  should_parse_movie_title: ({ args }) => [
    ["title", title(movie(args[0])), args[1]],
  ],
  should_parse_anime_movie_title: ({ args }) => {
    const p = movie(args[0]);
    return [
      ["title", title(p), args[1]],
      ["group", p?.releaseGroup, args[2]],
      ["year", p?.year, args[3]],
    ];
  },
  should_parse_anime_movie_title_without_year: ({ args }) => {
    const p = movie(args[0]);
    return [
      ["title", title(p), args[1]],
      ["group", p?.releaseGroup, args[2]],
    ];
  },
  should_parse_german_movie: ({ args }) => {
    const p = movie(args[0]);
    return [
      ["title", title(p), args[1]],
      ["edition", p?.edition ?? "", args[2]],
      ["year", p?.year, args[3]],
    ];
  },
  should_parse_movie_alternative_titles: ({ args }) => [
    ["titles", movie(args[0], true)?.titles, args[1]],
  ],
  should_parse_movie_folder_name: ({ args }) => [
    ["title", title(movie(args[0], true)), args[1]],
  ],
  should_parse_movie_year: ({ args }) => [
    ["year", movie(args[0])?.year, args[1]],
  ],
  should_parse_tmdb_id: ({ args }) => [
    ["tmdb id", movie(args[0])?.tmdbId ?? 0, args[1]],
  ],
  should_not_parse_wrong_language_in_title: ({ args }) => [
    ["languages", movie(args[0], true)?.languages, [lang("Unknown")]],
  ],
  should_parse_hardcoded_subs: ({ args }) => [
    ["subs", movie(args[0])?.hardcodedSubs ?? "", args[1] ?? ""],
  ],
  should_parse_imdb_in_title: ({ args }) => [
    ["imdb id", movie(args[0], true)?.imdbId, args[1]],
  ],
  should_normalize_imdbid: ({ args }) => [
    ["imdb id", normalizeImdbId(args[0]), args[1] ?? ""],
  ],
});

const contains =
  "english unknown french spanish german italian danish dutch japanese icelandic chinese russian romanian hindi thai bulgarian polish vietnamese swedish norwegian finnish turkish portuguese flemish greek korean hungarian hebrew lithuanian czech arabic ukrainian persian bengali telugu slovak latvian catalan malayalam kannada albanian afrikaans marathi tagalog urdu romansh mongolian georgian";
const named = (word: string) => lang(word[0]!.toUpperCase() + word.slice(1));
const asTitle = ["arabic", "persian", "bengali", "telugu", "slovak", "latvian"];
const asText = [
  "malayalam",
  "kannada",
  "albanian",
  "afrikaans",
  "marathi",
  "tagalog",
  "urdu",
  "romansh",
  "mongolian",
  "georgian",
];
const languageChecks =
  (word: string, wanted: ReturnType<typeof lang>[]): Check =>
  ({ args }) => {
    const got = asText.includes(word)
      ? parseLanguages(args[0])
      : (movie(args[0], !asTitle.includes(word))?.languages ?? []);
    return [["contains", has(got, wanted) || got, true]];
  };
const original = { id: -2 };
const count =
  (n: number): Check =>
  ({ args }) => [["languages", movie(args[0])?.languages.length, n]];

await fixture(
  "radarr",
  "LanguageParserFixture",
  {
    ...Object.fromEntries(
      contains
        .split(" ")
        .map((w) => [
          `should_parse_language_${w}`,
          languageChecks(w, [named(w)]),
        ]),
    ),
    should_parse_language_french_english: languageChecks("french_english", [
      lang("French"),
      lang("English"),
    ]),
    should_parse_language_brazilian_portuguese: languageChecks(
      "portuguese_br",
      [lang("Portuguese (Brazil)")],
    ),
    should_parse_language_polish_subbed: languageChecks("polish_subbed", [
      lang("Unknown"),
    ]),
    should_parse_language_ukrainian_multi: languageChecks("ukrainian_multi", [
      lang("Ukrainian"),
    ]),
    should_parse_language_spanish_latino: ({ args }) => [
      ["first", parseLanguages(args[0])[0], lang("Spanish (Latino)")],
    ],
    should_add_original_language_to_german_release_with_dl_tag: count(2),
    should_not_add_original_language_to_german_release_when_title_contains_web_dl:
      count(1),
    should_parse_original_title_from_release_name: ({ args }) => {
      const got = movie(args[0])?.languages ?? [];
      return [
        ["only Original", got.length === 1 && has(got, [original]), true],
      ];
    },
    should_add_original_language_and_english_to_german_release_with_ml_tag:
      count(3),
  },
  [
    "should_parse_subtitle_language_english",
    "should_parse_subtitle_language",
    "should_parse_subtitle_language_unknown",
    "should_parse_title_and_tags",
    "should_not_parse_false_title",
  ],
);

/** what ParseAndVerifyQuality expects; resolution 0 and modifier "none" are not checked */
function verify(
  name: string,
  source: string,
  proper: boolean,
  resolution: number,
  modifier: string,
): ReturnType<Check> {
  const got = quality(name);
  return [
    ["source", got.quality.source, source],
    ["resolution", resolution ? got.quality.resolution : 0, resolution],
    ["modifier", modifier === "none" ? "none" : got.quality.modifier, modifier],
    ["version", got.revision.version, proper ? 2 : 1],
  ];
}
// method: source, resolution, modifier, and whether the row says it is a proper
const qualityMethods: [string, string, number, string?, boolean?][] = [
  ["ts", "telesync", 720],
  ["cam", "cam", 0],
  ["sdtv_quality", "tv", 480],
  ["dvd_quality", "dvd", 0],
  ["dvdr_quality", "dvd", 480, "remux"],
  ["webdl480p_quality", "webdl", 480],
  ["webrip480p_quality", "webrip", 480],
  ["bluray480p_quality", "bluray", 480],
  ["hdtv720p_quality", "tv", 720],
  ["hdtv1080p_quality", "tv", 1080],
  ["hdtv2160p_quality", "tv", 2160],
  ["webdl720p_quality", "webdl", 720],
  ["webrip720p_quality", "webrip", 720],
  ["webdl1080p_quality", "webdl", 1080],
  ["webrip1080p_quality", "webrip", 1080],
  ["webdl2160p_quality", "webdl", 2160],
  ["webrip2160p_quality", "webrip", 2160],
  ["bluray720p_quality", "bluray", 720],
  ["bluray1080p_quality", "bluray", 1080],
  ["bluray2160p_quality", "bluray", 2160],
  ["bluray576p_quality", "bluray", 576, "none", false],
  ["remux720p_as_bluray720p_quality", "bluray", 720, "none", false],
  ["remux1080p_quality", "bluray", 1080, "remux", false],
  ["remux2160p_quality", "bluray", 2160, "remux", false],
  ["brdisk_1080p_quality", "bluray", 1080, "brdisk", false],
  ["raw_quality", "tv", 1080, "rawhd"],
];
const idents: Record<string, any> = {
  "QualitySource.TV": "tv",
  "QualitySource.DVD": "dvd",
  "QualitySource.WEBDL": "webdl",
  "QualitySource.BLURAY": "bluray",
  "Resolution.Unknown": 0,
  "Resolution.R480p": 480,
  "Resolution.R720p": 720,
  "Resolution.R1080p": 1080,
  "Resolution.R2160p": 2160,
  "Modifier.NONE": "none",
  "Modifier.REMUX": "remux",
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

await fixture("radarr", "QualityParserFixture", {
  ...Object.fromEntries(
    qualityMethods.map(
      ([name, source, resolution, modifier = "none", hasProper = true]) => [
        `should_parse_${name}`,
        (({ args }: Case) =>
          verify(
            args[0],
            source,
            hasProper && args[1],
            resolution,
            modifier,
          )) as Check,
      ],
    ),
  ),
  quality_parse: ({ args }) => verify(args[0], "unknown", args[1], 0, "none"),
  should_parse_quality_from_other_source: ({ args }) =>
    ["-", ".", " ", "_"].flatMap((sep) =>
      verify(
        `My series S01E01 ${args[0].replaceAll(" ", sep)}`,
        idents[args[1].ident],
        false,
        idents[args[2].ident],
        args[3] ? idents[args[3].ident] : "none",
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
});

await fixture("radarr", "ExtendedQualityParserRegex", {
  should_parse_reality_from_title: ({ args }) => [
    ["real", quality(args[0]).revision.real, args[1]],
  ],
  should_parse_version_from_title: ({ args }) => [
    ["version", quality(args[0]).revision.version, args[1]],
  ],
  should_parse_ultrahd_from_title: ({ args }) => [
    ["resolution", quality(args[0]).quality.resolution, 2160],
  ],
});

const group: Check = ({ args }) => [
  ["group", releaseGroup(args[0]), args[1] ?? ""],
];
await fixture("radarr", "ReleaseGroupParserFixture", {
  should_parse_release_group: group,
  should_parse_exception_release_group: group,
  should_not_include_extension_in_release_group: group,
  should_not_include_language_in_release_group: group,
  should_not_include_bad_suffix_in_release_group: group,
  should_parse_anime_release_groups: group,
  should_not_parse_anime_hash_as_release_group: ({ args }) => [
    ["group", releaseGroup(args[0]), ""],
  ],
});

await fixture("radarr", "EditionParserFixture", {
  should_parse_edition: ({ args }) => [
    ["edition", movie(args[0])?.edition ?? "", args[1]],
  ],
  should_not_parse_edition: ({ args }) => [
    ["edition", movie(args[0])?.edition ?? "", ""],
  ],
});

const forms = (formats: string[], word: string, want: string) =>
  formats.map((f): [string, unknown, unknown] => [
    f,
    cleanMovieTitle(f.replace("{0}", word)),
    want,
  ]);
const clean: Check = ({ args }) => [
  ["clean", cleanMovieTitle(args[0]), args[1]],
];
const middle = ["word.{0}.word", "word {0} word", "word-{0}-word"];
await fixture("radarr", "NormalizeTitleFixture", {
  should_normalize_series_title: clean,
  should_remove_special_characters_and_casing: clean,
  should_not_remove_from_the_beginning_of_the_title: clean,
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

await fixture("radarr", "HashedReleaseFixture", {
  should_properly_parse_hashed_releases: ({ args }) => {
    const p = parsePath(osAgnostic(args[0]), "movie");
    const wanted: Record<string, string> = {
      WEBDL720p: "WEBDL-720p",
      Bluray1080p: "Bluray-1080p",
      DVD: "DVD",
      HDTV720p: "HDTV-720p",
      WEBDL1080p: "WEBDL-1080p",
    };
    return [
      ["title", p?.titles[0], args[1]],
      [
        "quality",
        p?.quality.quality.name,
        wanted[args[2].ident.slice("Quality.".length)],
      ],
      ["group", p?.releaseGroup ?? "", args[3] ?? ""],
    ];
  },
});

const unparseable: Check = ({ args }) => [
  ["parsed", movie(args[0])?.titles ?? null, null],
];
const CHARS = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
await fixture("radarr", "CrapParserFixture", {
  should_not_parse_crap: unparseable,
  should_not_parse_file_name_without_proper_spacing: unparseable,
  should_not_parse_invalid_release_name: unparseable,
  should_not_parse_random: ({ args }) =>
    Array.from({ length: 500 }, (_, n) => {
      // fixed bytes, so a failure repeats
      const name = Array.from(
        { length: args[0] },
        (_, i) => CHARS[Bun.hash.crc32(`${n}:${i}`) % CHARS.length],
      ).join("");
      return [name, movie(name)?.titles ?? null, null];
    }),
});

describe("the rows upstream writes by hand", () => {
  test("accents go", () =>
    expect(cleanMovieTitle("Carnivàle")).toBe("carnivale"));

  test("an md5 is no release", () => {
    let hash = "CRAPPY TEST SEED";
    for (let i = 0; i < 100; i++) {
      hash = new Bun.CryptoHasher("md5")
        .update(hash)
        .digest("hex")
        .toUpperCase();
      expect(movie(hash)).toBeNull();
    }
  });

  test("a single letter in a title", () => {
    for (const [formats, want] of [
      [middle, "wordword"],
      [
        [
          "word.{0}.N.K.L.E.word",
          "word {0} N K L E word",
          "word-{0}-N-K-L-E-word",
        ],
        "wordankleword",
      ],
      [
        [
          "word.N.K.L.E.{0}.word",
          "word N K L E {0} word",
          "word-N-K-L-E-{0}-word",
        ],
        "wordnkleaword",
      ],
    ] as const) {
      for (const f of formats)
        expect(cleanMovieTitle(f.replace("{0}", "a"))).toBe(want);
    }
    expect(cleanMovieTitle("Tokyo Ghoul A")).toBe("tokyoghoula");
  });
});
