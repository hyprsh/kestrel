// The backing-profile table and what the household sets on top.
import { describe, expect, test } from "bun:test";
import { lang } from "../../src/release/language.ts";
import { qualities } from "../../src/release/quality.ts";
import type { Kind } from "../../src/release/types.ts";
import { evaluate, type Title } from "../../src/scoring/evaluate.ts";
import {
  type AudioLanguage,
  atCutoff,
  backingName,
  FAMILIES,
  heightBounds,
  ladder,
  type ProfileSpec,
  type ReleaseFamily,
  resolveProfile,
  upgradesLimited,
} from "../../src/scoring/profile.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { englishHD, release } from "./fake.ts";

const snap = embeddedSnapshot();
const resolved = (spec: ProfileSpec) => resolveProfile(snap, spec)!;
const KINDS: Kind[] = ["movie", "series"];
const LANGUAGES: AudioLanguage[] = ["English", "German", "French"];

// family, rule (with the named language), Primary Language, uhd, TRaSH profile for Movies and for Series
type Row = [
  ReleaseFamily,
  "primary" | "original" | AudioLanguage,
  AudioLanguage,
  boolean,
  string?,
  string?,
];
const table: Row[] = [
  ["bluray-web", "primary", "English", false, "hd-bluray-web", "web-1080p"],
  ["bluray-web", "primary", "English", true, "uhd-bluray-web", "web-2160p"],
  [
    "bluray-web",
    "primary",
    "German",
    false,
    "german-hd-bluray-web",
    "german-hd-bluray-web",
  ],
  [
    "bluray-web",
    "primary",
    "French",
    true,
    "french-multi-vf-uhd-bluray-web",
    "french-multi-vf-bluray-web-2160p",
  ],
  ["bluray-web", "original", "German", false, "hd-bluray-web", "web-1080p"],
  ["bluray-web", "original", "German", true, "uhd-bluray-web", "web-2160p"],
  [
    "bluray-web",
    "original",
    "French",
    false,
    "french-multi-vo-hd-bluray-web",
    "french-multi-vo-bluray-web-1080p",
  ],
  [
    "bluray-web",
    "German",
    "English",
    false,
    "german-hd-bluray-web",
    "german-hd-bluray-web",
  ],
  [
    "bluray-web",
    "French",
    "English",
    false,
    "french-multi-vf-hd-bluray-web",
    "french-multi-vf-bluray-web-1080p",
  ],
  [
    "remux-web",
    "primary",
    "English",
    false,
    "remux-web-1080p",
    "remux-web-1080p",
  ],
  [
    "remux-web",
    "primary",
    "English",
    true,
    "remux-web-2160p",
    "remux-web-2160p",
  ],
  [
    "remux-web",
    "primary",
    "German",
    false,
    "german-hd-remux-web",
    "german-hd-remux-web",
  ],
  [
    "remux-web",
    "primary",
    "German",
    true,
    "german-uhd-remux-web",
    "german-uhd-remux-web",
  ],
  ["remux-web", "primary", "French", false, "french-multi-vf-hd-remux-web"],
  ["remux-web", "primary", "French", true, "french-multi-vf-uhd-remux-web"],
  [
    "remux-web",
    "original",
    "German",
    false,
    "remux-web-1080p",
    "remux-web-1080p",
  ],
  [
    "remux-web",
    "original",
    "French",
    false,
    "french-multi-vo-hd-remux-web",
    "remux-web-1080p",
  ],
  [
    "remux-web",
    "original",
    "French",
    true,
    "french-multi-vo-uhd-remux-web",
    "remux-web-2160p",
  ],
  [
    "remux-web",
    "English",
    "French",
    true,
    "remux-web-2160p",
    "remux-web-2160p",
  ],
  ["web", "primary", "English", false, "web-1080p", "web-1080p"],
  ["web", "primary", "English", true, "web-2160p", "web-2160p"],
  ["web", "primary", "German", false],
  ["web", "primary", "French", false],
  ["web", "original", "French", false, "web-1080p", "web-1080p"],
  ["web", "German", "English", false],
  ["sqp", "primary", "English", false, "sqp-1-1080p"],
  ["sqp", "primary", "English", true, "sqp-1-2160p"],
  ["sqp", "original", "French", false, "sqp-1-1080p"],
  ["sqp", "primary", "German", false],
  ["sqp", "French", "English", false],
];

test("the TRaSH profile behind every recipe", () => {
  for (const [family, rule, primary, uhd, movie, series] of table) {
    const named =
      rule === "primary" || rule === "original"
        ? { rule }
        : { rule: "named" as const, language: rule };
    const spec: ProfileSpec = { family, primary, uhd, ...named };
    expect({
      spec,
      movie: backingName(spec, "movie"),
      series: backingName(spec, "series"),
    }).toEqual({ spec, movie, series });
  }
});

test("every name the table gives is in the bundled data", () => {
  const missing: string[] = [];
  for (const family of FAMILIES)
    for (const rule of ["primary", "original", "named"] as const)
      for (const language of LANGUAGES)
        for (const uhd of [false, true])
          for (const kind of KINDS) {
            const name = backingName(
              { family, rule, language, primary: language, uhd },
              kind,
            );
            if (name && !snap.apps[kind].profiles.has(name))
              missing.push(`${kind} ${name}`);
          }
  expect(missing).toEqual([]);
});

test("Any is Bluray + WEB up to 1080p", () => {
  for (const family of ["remux-web", "web", "sqp"] as const)
    expect(
      resolveProfile(snap, { ...englishHD, any: true, family }),
    ).toBeNull();
  expect(
    resolveProfile(snap, { ...englishHD, any: true, uhd: true }),
  ).toBeNull();
  const hd = resolved(englishHD);
  const any = resolved({ ...englishHD, any: true });
  expect([hd.minHeight, hd.maxHeight, any.minHeight, any.maxHeight]).toEqual([
    720, 1080, 0, 1080,
  ]);
  for (const q of ["SDTV", "DVD", "WEBDL-480p", "Bluray-576p", "WEBDL-1080p"])
    expect(any.sets.movie!.qualities).toContain(q);
  expect(hd.sets.movie!.qualities).not.toContain("SDTV");
  for (const q of ["WEBDL-720p", "WEBRip-720p", "WEBDL-1080p"])
    expect(any.sets.series!.qualities).toContain(q);
});

test("a recipe applies to the kinds that have a profile", () => {
  for (const spec of [
    { ...englishHD, family: "sqp" },
    { rule: "primary", primary: "French", family: "remux-web" },
  ] as ProfileSpec[]) {
    expect(Object.keys(resolved(spec).sets)).toEqual(["movie"]);
  }
  expect(
    resolveProfile(snap, { rule: "primary", primary: "German", family: "web" }),
  ).toBeNull();
});

test("height bounds", () => {
  expect([
    heightBounds(false, false),
    heightBounds(false, true),
    heightBounds(true, false),
  ]).toEqual([
    [720, 1080],
    [0, 1080],
    [2160, 2160],
  ]);
});

const GB = 2 ** 30;
const show: Title = {
  name: "Show",
  year: 2020,
  originalLanguage: lang("English"),
  seasonEpisodes: 8,
};
const tooBig = (
  spec: ProfileSpec,
  name: string,
  kind: Kind,
  size: number,
  title = show,
) =>
  evaluate(
    { parsed: release(name, kind), size },
    title,
    resolved(spec),
  ).rejections.includes("size");

test("a size limit per Movie", () => {
  const spec = {
    ...englishHD,
    overlay: { movieSize: { min: 2 * GB, max: 10 * GB } },
  };
  const at = (size: number) =>
    tooBig(spec, "A.Movie.2020.1080p.WEB-DL.DD5.1.H264-GRP", "movie", size);
  expect([1, 2, 6, 10, 11, 0].map((gb) => at(gb * GB))).toEqual([
    true,
    false,
    false,
    false,
    true,
    false,
  ]);
});

test("a size limit per episode", () => {
  const spec = {
    ...englishHD,
    overlay: { episodeSize: { min: GB, max: 10 * GB } },
  };
  const at = (episodes: string, size: number, title = show) =>
    tooBig(
      spec,
      `Show.${episodes}.1080p.WEB-DL.DD5.1.H264-GRP`,
      "series",
      size,
      title,
    );
  expect(at("S01E01", 6 * GB)).toBeFalse();
  expect(at("S01E01", 12 * GB)).toBeTrue();
  expect(at("S01E01E02", 12 * GB)).toBeFalse();
  expect(at("S01", 40 * GB)).toBeFalse();
  expect(at("S01", 4 * GB)).toBeTrue();
  expect(at("S01", 4 * GB, { ...show, seasonEpisodes: 0 })).toBeFalse();
});

test("no overlay changes nothing and never stops upgrading", () => {
  const plain = resolved(englishHD);
  const empty = resolved({ ...englishHD, overlay: {} });
  for (const kind of KINDS) {
    expect(empty.sets[kind]!.qualities).toEqual(plain.sets[kind]!.qualities);
    expect(empty.sets[kind]!.minScore).toBe(plain.sets[kind]!.minScore);
    expect(upgradesLimited(empty, kind)).toBeFalse();
    expect(atCutoff(empty, kind, "WEBDL-1080p", 1_000_000)).toBeFalse();
  }
});

test("the household’s order and ticks", () => {
  const base = resolved(englishHD).sets;
  const steps = base.series!.ladder;
  expect(new Set(steps.map((q) => q.name)).size).toBe(steps.length);
  expect(steps.filter((q) => q.accepted).map((q) => q.name)).toEqual(
    base.series!.qualities,
  );

  const prefs = [
    { name: "WEBDL-1080p", accepted: true },
    { name: "Bluray-1080p", accepted: false },
  ];
  const own = resolved({
    ...englishHD,
    overlay: { series: { qualities: prefs } },
  });
  expect(own.sets.series!.ladder.slice(0, 2)).toEqual(prefs);
  expect(own.sets.series!.ladder).toHaveLength(steps.length);
  expect(own.sets.series!.qualities).not.toContain("Bluray-1080p");
  expect(
    ladder("series", [720, 1080], own.sets.series!.trashQualities),
  ).toEqual(steps);
  expect(own.sets.movie!.ladder).toEqual(base.movie!.ladder);
  const v = evaluate(
    { parsed: release("Show.S01E01.1080p.BluRay.DD5.1.x264-GRP", "series") },
    show,
    own,
  );
  expect(v.rejections).toContain("quality");
});

test("a minimum score of the household’s own", () => {
  const set = resolved({ ...englishHD, overlay: { minScore: 77 } }).sets.movie!;
  expect([set.minScore, set.trashMinScore]).toEqual([
    77,
    resolved(englishHD).sets.movie!.minScore,
  ]);
});

describe("a file is good enough", () => {
  const chosen = ["Bluray-1080p", "WEBDL-1080p", "WEBRip-1080p"].map(
    (name) => ({ name, accepted: true }),
  );
  const both = resolved({
    ...englishHD,
    overlay: {
      upgradeUntil: 2000,
      series: { qualities: chosen, cutoff: "WEBDL-1080p" },
    },
  });

  test.each([
    ["WEBDL-1080p", 2000, true],
    ["WEBDL-1080p", 1999, false],
    ["Bluray-1080p", 3000, true],
    ["WEBRip-1080p", 9000, false],
    ["Raw-HD", 9000, false],
    ["", 9000, false],
  ])("%p at %p", (quality, score, want) =>
    expect(atCutoff(both, "series", quality, score)).toBe(want),
  );

  test("by quality or score alone", () => {
    const quality = resolved({
      ...englishHD,
      overlay: { series: { cutoff: "WEBDL-1080p" } },
    });
    expect(atCutoff(quality, "series", "WEBDL-1080p", -500)).toBeTrue();
    expect(atCutoff(quality, "series", "WEBRip-1080p", 5000)).toBeFalse();
    const score = resolved({ ...englishHD, overlay: { upgradeUntil: 2000 } });
    expect(atCutoff(score, "series", "HDTV-720p", 2000)).toBeTrue();
    expect(atCutoff(score, "series", "Bluray-1080p", 1999)).toBeFalse();
    expect([both.sets.movie!.cutoff, both.sets.series!.cutoff]).toEqual([
      "",
      "WEBDL-1080p",
    ]);
  });
});

test("a 4K Profile accepts 4K qualities only", () => {
  const uhd = new Set(
    qualities("movie").flatMap((q) => (q.resolution === 2160 ? [q.name] : [])),
  );
  expect(
    resolved({ ...englishHD, uhd: true }).sets.movie!.qualities.filter(
      (q) => !uhd.has(q),
    ),
  ).toEqual([]);
});
