import { describe, expect, test } from "bun:test";
import { lang } from "../../src/release/language.ts";
import type { Release, Title } from "../../src/scoring/evaluate.ts";
import { loadSnapshot } from "../../src/scoring/snapshot.ts";
import {
  englishHD,
  Fake,
  groupSpec,
  judge,
  release,
  spec,
  titleEN,
  titleSpec,
  unknownTitle,
} from "./fake.ts";

/** whether the single Custom Format "CF" matched under the English HD Profile */
const matches = (specs: object[], rel: Release, title: Title = titleEN) => {
  const snap = new Fake()
    .cf("radarr", "cf1", "CF", { default: 1 }, ...specs)
    .profile("radarr", "hd-bluray-web", "p1", { CF: "cf1" })
    .load();
  return judge(snap, englishHD, rel, title).matched.length === 1;
};
const movie = (name: string, extra: Partial<Release> = {}): Release => ({
  parsed: release(name),
  ...extra,
});
const WEB = "A.Movie.2020.1080p.WEB-DL.DD5.1.H264-GRP";
const DL = "A.Movie.2020.German.DL.1080p.WEB-DL.DD5.1.H264-GRP";
const GERMAN = "A.Movie.2020.German.1080p.WEB-DL.DD5.1.H264-GRP";

describe("conditions of one type are or-ed unless required", () => {
  const no = { required: true };
  test.each([
    [
      "one of several optional matches",
      [titleSpec("NOPE"), titleSpec("1080p")],
      true,
    ],
    ["none matches", [titleSpec("NOPE"), titleSpec("ALSONOPE")], false],
    [
      "required and matching, optional not",
      [titleSpec("1080p", no), titleSpec("NOPE")],
      true,
    ],
    [
      "a required one fails",
      [titleSpec("1080p", no), titleSpec("NOPE", no), titleSpec("WEB")],
      false,
    ],
    ["negated inverts", [titleSpec("NOPE", { negate: true })], true],
    [
      "negated that matches fails",
      [titleSpec("1080p", { negate: true })],
      false,
    ],
    [
      "required negation",
      [
        titleSpec("1080p", no),
        titleSpec("HDR", { negate: true, required: true }),
      ],
      true,
    ],
    ["types are and-ed", [titleSpec("1080p"), groupSpec("OTHER")], false],
    ["types both match", [titleSpec("1080p"), groupSpec("GRP")], true],
    ["case does not matter", [titleSpec("web-dl")], true],
  ])("%s", (_, specs, want) => expect(matches(specs, movie(WEB))).toBe(want));
});

test("lookbehind and lookahead work", () => {
  expect(
    matches(
      [titleSpec("(?<=German\\.)DL(?=\\.DD)")],
      movie("A.Movie.2020.1080p.BluRay.German.DL.DD5.1.x264-GRP"),
    ),
  ).toBeTrue();
});

test("a release without a group matches no group regex, and its negation holds", () => {
  const bare = movie("A.Movie.2020.1080p.WEB-DL.DD5.1.H264");
  expect(matches([groupSpec("^GRP$")], movie(WEB))).toBeTrue();
  expect(matches([groupSpec(".*")], bare)).toBeFalse();
  expect(matches([groupSpec("^GRP$", { negate: true })], bare)).toBeTrue();
});

test("a title condition also tries the file name", () => {
  expect(
    matches(
      [titleSpec("REMUXED")],
      movie(WEB, { filename: "something-REMUXED.mkv" }),
    ),
  ).toBeTrue();
});

test("source, resolution and modifier", () => {
  const remux = movie("A.Movie.2020.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-GRP");
  const web = movie("A.Movie.2020.2160p.WEB-DL.DD5.1.H265-GRP");
  const is = (implementation: string, value: number, rel: Release) =>
    matches([spec(implementation, { value })], rel);
  expect(is("SourceSpecification", 9, remux)).toBeTrue();
  expect(is("SourceSpecification", 7, web)).toBeTrue();
  expect(is("SourceSpecification", 7, remux)).toBeFalse();
  expect(is("ResolutionSpecification", 1080, remux)).toBeTrue();
  expect(is("ResolutionSpecification", 2160, remux)).toBeFalse();
  expect(is("QualityModifierSpecification", 5, remux)).toBeTrue();
  expect(is("QualityModifierSpecification", 5, web)).toBeFalse();
});

test("indexer flags", () => {
  const scene = spec("IndexerFlagSpecification", { value: 128 });
  expect(matches([scene], movie(WEB))).toBeFalse();
  expect(matches([scene], movie(WEB, { indexerFlags: 4 }))).toBeTrue();
  expect(
    matches(
      [spec("IndexerFlagSpecification", { value: 1 })],
      movie(WEB, { indexerFlags: 4 }),
    ),
  ).toBeFalse();
});

test("size, edition and year", () => {
  const rel = movie("A.Movie.2020.EXTENDED.1080p.WEB-DL.DD5.1.H264-GRP", {
    size: 5 * 2 ** 30,
  });
  const is = (implementation: string, fields: object) =>
    matches([spec(implementation, fields)], rel);
  expect(is("SizeSpecification", { min: 1, max: 5 })).toBeTrue();
  expect(is("SizeSpecification", { min: 5, max: 10 })).toBeFalse();
  expect(is("SizeSpecification", { min: 0, max: 4 })).toBeFalse();
  expect(is("EditionSpecification", { value: "extended" })).toBeTrue();
  expect(is("EditionSpecification", { value: "imax" })).toBeFalse();
  expect(is("YearSpecification", { min: 2015, max: 2020 })).toBeTrue();
  expect(is("YearSpecification", { min: 2021, max: 2030 })).toBeFalse();
});

test("languages", () => {
  const german = spec("LanguageSpecification", { value: 4 });
  const original = spec("LanguageSpecification", { value: -2 });
  const notGerman = spec("LanguageSpecification", {
    value: 4,
    exceptLanguage: true,
  });
  expect(matches([german], movie(DL))).toBeTrue();
  expect(matches([original], movie(DL))).toBeTrue();
  expect(matches([original], movie(GERMAN))).toBeFalse();
  expect(matches([original], movie(DL), unknownTitle)).toBeFalse();
  expect(matches([notGerman], movie(DL))).toBeTrue();
  expect(matches([notGerman], movie(GERMAN))).toBeFalse();
  expect(
    matches([spec("LanguageSpecification", { value: 1 })], movie(WEB)),
  ).toBeTrue();
  expect(matches([german], movie(WEB))).toBeFalse();
  expect(
    matches([german], movie(WEB, { indexerLanguages: [lang("German")] })),
  ).toBeTrue();
});

test("Series use Sonarr data and its release type", () => {
  const snap = new Fake()
    .cf(
      "sonarr",
      "s1",
      "Season Pack",
      { default: 10 },
      spec("ReleaseTypeSpecification", { value: 3 }),
    )
    .cf(
      "sonarr",
      "s2",
      "Web",
      { default: 5 },
      spec("SourceSpecification", { value: 3 }),
    )
    .cf(
      "sonarr",
      "s3",
      "Bluray Raw",
      { default: 1 },
      spec("SourceSpecification", { value: 7 }),
    )
    .cf(
      "sonarr",
      "s4",
      "Title",
      { default: 100 },
      titleSpec("^Show\\.S01\\.1080p"),
    )
    .cf("radarr", "m1", "Movie Only", { default: 1000 }, titleSpec("."))
    .profile("sonarr", "web-1080p", "sp", {
      "Season Pack": "s1",
      Web: "s2",
      "Bluray Raw": "s3",
      Title: "s4",
    })
    .profile("radarr", "hd-bluray-web", "p1", { "Movie Only": "m1" })
    .load();
  const v = judge(snap, englishHD, {
    parsed: release("Show.S01.1080p.WEB-DL.DD5.1.H264-GRP", "series"),
  });
  expect(v.matched.map((m) => m.name)).toEqual(["Season Pack", "Title", "Web"]);
  expect(v).toMatchObject({ score: 115, accepted: true });
});

describe("bad data rejects the whole snapshot", () => {
  const cf = (...specs: object[]) =>
    new Fake().cf("radarr", "x", "X", { default: 1 }, ...specs);
  test.each([
    [
      "unknown condition type",
      cf(spec("MysterySpecification", { value: 1 })),
      "unknown condition type",
    ],
    [
      "regex that does not compile",
      cf(titleSpec("(unclosed")),
      "radarr/cf/x.json",
    ],
    [
      "no trash_id",
      new Fake().cf("radarr", "", "X", {}, titleSpec("a")),
      "trash_id",
    ],
    ["no conditions", cf(), "no specifications"],
    [
      "Series-only condition in Radarr data",
      cf(spec("ReleaseTypeSpecification", { value: 1 })),
      "unknown condition type",
    ],
    [
      "profile with a missing Custom Format",
      new Fake().profile("radarr", "hd-bluray-web", "p1", { Ghost: "nope" }),
      "unknown trash_id",
    ],
    [
      "group with a missing Custom Format",
      new Fake().group("radarr", "g", true, {}, [{ trash_id: "nope" }]),
      "unknown trash_id",
    ],
    [
      "duplicate trash_id",
      cf(titleSpec("a"))
        .cf("radarr", "x", "X", {}, titleSpec("a"))
        .cf("radarr", "y", "Y", {}, titleSpec("a")),
      "also used",
    ],
  ])("%s", (name, fake, message) => {
    if (name === "duplicate trash_id")
      (fake.files["radarr/cf/y.json"] as { trash_id: string }).trash_id = "x";
    expect(() => fake.load()).toThrow(message);
  });

  test("an app with nothing in it", () =>
    expect(() => loadSnapshot({})).toThrow("is empty"));
});

test("wrongly typed data rejects the snapshot", () => {
  const one = () =>
    new Fake().cf("radarr", "x", "X", { default: 1 }, titleSpec("a"));
  expect(() =>
    new Fake()
      .cf(
        "radarr",
        "x",
        "X",
        { default: "100" as unknown as number },
        titleSpec("a"),
      )
      .load(),
  ).toThrow("whole number");
  expect(() =>
    new Fake()
      .cf("radarr", "x", "X", {}, { ...titleSpec("a"), negate: "false" })
      .load(),
  ).toThrow("boolean");
  const bad = one().profile("radarr", "hd-bluray-web", "p1");
  Object.assign(
    bad.files["radarr/quality-profiles/hd-bluray-web.json"] as object,
    { minFormatScore: "abc" },
  );
  expect(() => bad.load()).toThrow("minFormatScore");
  Object.assign(
    bad.files["radarr/quality-profiles/hd-bluray-web.json"] as object,
    { minFormatScore: 0, items: {} },
  );
  expect(() => bad.load()).toThrow("items");
});
