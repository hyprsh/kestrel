// What rejects a Release: language, resolution, quality, score, blocklist.
import { describe, expect, test } from "bun:test";
import { lang, parseLanguages } from "../../src/release/language.ts";
import type { Release } from "../../src/scoring/evaluate.ts";
import type { ProfileSpec } from "../../src/scoring/profile.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import {
  englishHD,
  Fake,
  germanHD,
  judge,
  release,
  titleEN,
  titleSpec,
  unknownTitle,
} from "./fake.ts";

const snap = new Fake().load();
const ENGLISH = "A.Movie.2020.1080p.WEB-DL.DD5.1.H264-GRP";
const DL = "A.Movie.2020.German.DL.1080p.WEB-DL.DD5.1.H264-GRP";
const GERMAN = "A.Movie.2020.German.1080p.WEB-DL.DD5.1.H264-GRP";
const FRENCH = "A.Movie.2020.FRENCH.1080p.WEB-DL.DD5.1.H264-GRP";
const titleDE = { ...titleEN, originalLanguage: lang("German") };
const titleFR = { ...titleEN, originalLanguage: lang("French") };
const movie = (name: string, extra: Partial<Release> = {}): Release => ({
  parsed: release(name),
  ...extra,
});
const why = (spec: ProfileSpec, rel: string | Release, title = titleEN) =>
  judge(snap, spec, rel, title).rejections;

test("a Primary-Language Profile needs that audio", () => {
  expect(why(germanHD, GERMAN)).toEqual([]);
  expect(why(germanHD, DL)).toEqual([]);
  expect(why(germanHD, ENGLISH)).toEqual(["language"]);
  expect(why(englishHD, ENGLISH)).toEqual([]);
  expect(why(englishHD, GERMAN)).toEqual(["language"]);
  expect(
    why(
      { rule: "primary", primary: "French" },
      "A.Movie.2020.TRUEFRENCH.1080p.WEB-DL.DD5.1.H264-GRP",
    ),
  ).toEqual([]);
});

describe("the Original Language alone", () => {
  const offer: ProfileSpec = { ...germanHD, originalChoice: "offer" };
  const accept: ProfileSpec = { ...germanHD, originalChoice: "accept" };

  test("is offered, accepted or rejected as the Profile says", () => {
    expect(why(offer, ENGLISH)).toEqual(["original_only"]);
    expect(why(accept, ENGLISH)).toEqual([]);
    expect(why(germanHD, ENGLISH)).toEqual(["language"]);
    expect(why(offer, DL)).toEqual([]);
  });
  test("does not let another language in", () => {
    expect(why(offer, FRENCH)).toEqual(["language"]);
    expect(why(accept, FRENCH)).toEqual(["language"]);
  });
  test("changes nothing when it is the Primary Language or unknown", () => {
    expect(
      why(
        accept,
        movie(ENGLISH, { indexerLanguages: [lang("English")] }),
        titleDE,
      ),
    ).toEqual(["language"]);
    expect(why(offer, ENGLISH, unknownTitle)).toEqual(["language"]);
    expect(why(accept, ENGLISH, unknownTitle)).toEqual(["language"]);
  });
  test("of a named-language Profile is judged against that language", () => {
    const named: ProfileSpec = {
      rule: "named",
      language: "German",
      primary: "English",
      originalChoice: "offer",
    };
    expect(why(named, ENGLISH)).toEqual(["original_only"]);
    expect(why(named, DL)).toEqual([]);
    expect(
      why(
        named,
        movie(ENGLISH, { indexerLanguages: [lang("English")] }),
        titleFR,
      ),
    ).toEqual(["language"]);
    expect(why({ ...named, originalChoice: "reject" }, ENGLISH)).toEqual([
      "language",
    ]);
    expect(why({ ...named, originalChoice: "accept" }, ENGLISH)).toEqual([]);
  });
});

test("an Original-Language Profile needs the Original Language", () => {
  const original: ProfileSpec = { rule: "original", primary: "German" };
  expect(why(original, ENGLISH)).toEqual([]);
  expect(why(original, DL)).toEqual([]);
  expect(why(original, GERMAN)).toEqual(["language"]);
  expect(why(original, ENGLISH, unknownTitle)).toEqual([
    "original_language_unknown",
  ]);
  expect(
    why({ ...original, originalChoice: "accept" }, ENGLISH, unknownTitle),
  ).toEqual(["original_language_unknown"]);
});

test("the languages of the verdict", () => {
  const names = (rel: string | Release, title = titleEN) =>
    judge(snap, germanHD, rel, title).languages.map((l) => l.name);
  expect(names(DL)).toEqual(["German", "English"]);
  expect(names(DL, titleDE)).toEqual(["German", "Unknown"]);
  expect(names(movie(GERMAN, { indexerLanguages: [lang("French")] }))).toEqual([
    "French",
  ]);
});

describe("a language in the Title’s own name is not the Release’s", () => {
  const doctor = {
    name: "The German Doctor",
    year: 2013,
    originalLanguage: lang("Spanish"),
  };
  // the parser already swaps the title it finds for "A Movie"; this is the
  // release whose name the Library knows better than the parser did
  const unswapped = (name: string): Release => {
    const parsed = release(name);
    return {
      parsed: {
        ...parsed,
        simpleReleaseTitle: parsed.releaseTitle,
        languages: parseLanguages(parsed.releaseTitle),
      },
    };
  };
  const names = (rel: Release, title = doctor) =>
    judge(snap, englishHD, rel, title).languages.map((l) => l.name);

  test("for a Movie", () => {
    expect(
      names(unswapped("The.German.Doctor.2013.1080p.BluRay.x264-GRP")),
    ).toEqual(["Spanish"]);
    expect(
      names(unswapped("The.German.Doctor.2013.German.1080p.BluRay.x264-GRP")),
    ).toEqual(["German"]);
    expect(
      names(unswapped("The.German.Doctor.2013.1080p.BluRay.x264-GRP"), {
        ...doctor,
        name: "Wakolda",
      }),
    ).toEqual(["German"]);
    expect(
      names(unswapped("The.German.Doctor.2013.1080p.BluRay.x264-GRP"), {
        ...doctor,
        name: "The German Doctor!",
      }),
    ).toEqual(["Spanish"]);
  });
  test("unless the indexer says so", () => {
    expect(
      names({
        ...unswapped("The.German.Doctor.2013.1080p.BluRay.x264-GRP"),
        indexerLanguages: [lang("German")],
      }),
    ).toEqual(["German"]);
  });
  test("for an episode title", () => {
    const rel = {
      parsed: release(
        "Show.S01E01.The.German.One.1080p.WEB-DL.DD5.1.H.264-GRP",
        "series",
      ),
    };
    const show = {
      name: "Show",
      year: 2020,
      originalLanguage: lang("English"),
    };
    expect(
      names(rel, { ...show, episodeTitles: ["The German One"] } as typeof show),
    ).toEqual(["English"]);
    expect(names(rel, show)).toEqual(["German"]);
  });
});

test("resolution bounds follow the kind of Profile", () => {
  const at = (p: number) =>
    `A.Movie.2020.${p}p.${p === 576 ? "BluRay.x264" : "WEB-DL.DD5.1.H264"}-GRP`;
  const accepted = (spec: ProfileSpec) =>
    [480, 576, 720, 1080, 2160].filter(
      (p) => !why(spec, at(p)).includes("resolution"),
    );
  expect(accepted(englishHD)).toEqual([720, 1080]);
  expect(accepted({ ...englishHD, any: true })).toEqual([480, 576, 720, 1080]);
  expect(accepted({ ...englishHD, uhd: true })).toEqual([2160]);
  expect(why(englishHD, "A.Movie.2020.WEB-DL.DD5.1.H264-GRP")).toContain(
    "resolution",
  );
});

test("the minimum score is inclusive", () => {
  const build = (score: number, minScore: number) => {
    const one = new Fake()
      .cf("radarr", "cf1", "CF", { default: score }, titleSpec("1080p"))
      .profile("radarr", "hd-bluray-web", "p1", { CF: "cf1" }, { minScore });
    return judge(one.load(), englishHD, ENGLISH);
  };
  expect(build(0, 0)).toMatchObject({ accepted: true, minScore: 0 });
  expect(build(10, 10).accepted).toBeTrue();
  expect(build(9, 10).rejections).toEqual(["below_min_score"]);
  expect(build(-35000, 0).accepted).toBeFalse();
});

test("every rejection is reported, in order", () => {
  expect(why(germanHD, movie(ENGLISH, { blocklisted: true }))).toEqual([
    "language",
    "blocklisted",
  ]);
  expect(why(englishHD, movie(ENGLISH, { blocklisted: true }))).toEqual([
    "blocklisted",
  ]);
  expect(
    why(germanHD, "A.Movie.2020.2160p.UHD.BluRay.REMUX.HEVC.TrueHD-GRP").slice(
      0,
      3,
    ),
  ).toEqual(["resolution", "quality", "language"]);
});

test("qualities against TRaSH’s own profiles", () => {
  const real = embeddedSnapshot();
  const rejected = (spec: ProfileSpec, rel: Release) =>
    judge(real, spec, rel).rejections.includes("quality");
  const uhd = { ...englishHD, uhd: true };
  const any = { ...englishHD, any: true };
  expect(rejected(englishHD, movie(ENGLISH))).toBeFalse();
  expect(
    rejected(englishHD, movie("A.Movie.2020.720p.BluRay.x264-GRP")),
  ).toBeFalse();
  expect(
    rejected(
      englishHD,
      movie("A.Movie.2020.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-GRP"),
    ),
  ).toBeTrue();
  expect(
    rejected(englishHD, movie("A.Movie.2020.1080p.HDTV.x264-GRP")),
  ).toBeTrue();
  expect(
    rejected(uhd, movie("A.Movie.2020.2160p.WEB-DL.DD5.1.H265-GRP")),
  ).toBeFalse();
  expect(
    rejected(uhd, movie("A.Movie.2020.2160p.UHD.BluRay.REMUX.HEVC.TrueHD-GRP")),
  ).toBeTrue();
  expect(rejected(any, movie("A.Movie.2020.DVDRip.x264-GRP"))).toBeFalse();
  expect(
    rejected(
      any,
      movie("A.Movie.2020.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-GRP"),
    ),
  ).toBeTrue();
  const series = (name: string): Release => ({
    parsed: release(name, "series"),
  });
  expect(
    rejected(englishHD, series("Show.S01E01.1080p.WEB-DL.DD5.1.H.264-GRP")),
  ).toBeFalse();
  expect(
    rejected(
      englishHD,
      series("Show.S01E01.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-GRP"),
    ),
  ).toBeTrue();
  const unknown = movie(ENGLISH);
  unknown.parsed.quality.quality = {
    id: 0,
    name: "Unknown",
    source: "unknown",
    resolution: 0,
    modifier: "none",
  };
  expect(rejected(englishHD, unknown)).toBeTrue();
});

test("a parse read back from JSON scores as the fresh one", () => {
  const fresh = release(
    "Show.S01E01.The.German.One.1080p.WEB-DL.DD5.1.H.264-GRP",
    "series",
  );
  const stored = JSON.parse(JSON.stringify(fresh)) as typeof fresh;
  const show = {
    name: "Show",
    year: 2020,
    originalLanguage: lang("English"),
    episodeTitles: ["The German One"],
  };
  expect(judge(snap, englishHD, { parsed: stored }, show)).toEqual(
    judge(snap, englishHD, { parsed: fresh }, show),
  );
  expect(judge(snap, englishHD, { parsed: stored }, show).rejections).toEqual(
    [],
  );
});
