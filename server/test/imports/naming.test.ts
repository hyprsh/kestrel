import { describe, expect, test } from "bun:test";
import {
  episodeFileName,
  type FileFacts,
  movieFileName,
  movieFolder,
  type NamedTitle,
  NamingError,
  seasonFolder,
  seriesFolder,
  subtitleFileName,
} from "../../src/imports/naming.ts";
import type { AudioTrack, Info } from "../../src/probe/probe.ts";
import type { ParsedRelease } from "../../src/release/types.ts";

const rel = (
  name: string,
  { version = 1, isRepack = false, edition = "", group = "GRP" } = {},
) =>
  ({
    edition,
    releaseGroup: group,
    quality: { quality: { name }, revision: { version, isRepack } },
  }) as unknown as ParsedRelease;

const track = (
  codec: string,
  channels: number,
  more: Partial<AudioTrack> = {},
): AudioTrack => ({
  codec,
  channels,
  profile: "",
  language: "",
  default: false,
  ...more,
});
const probed = (more: Partial<Info> = {}): Info => ({
  size: 0,
  durationMs: 0,
  hasVideo: true,
  width: 0,
  height: 0,
  videoCodec: "",
  hdr: "",
  audio: [],
  ...more,
});
const facts = (more: Partial<FileFacts> = {}): FileFacts => ({
  release: rel("Bluray-1080p"),
  probe: probed(),
  languages: [],
  primary: "deu",
  ...more,
});

const dune: NamedTitle = {
  name: "Dune",
  year: 2021,
  tmdbId: 438631,
  originalLanguage: "eng",
};
const folder = "Dune (2021) {tmdb-438631}";
const long = "abcdefghi ".repeat(40).trim();

describe("folders", () => {
  test.each([
    ["Dune", 2021, "Dune (2021) {tmdb-1}"],
    ["Dune", null, "Dune {tmdb-1}"],
    ["Mission: Impossible", 1996, "Mission - Impossible (1996) {tmdb-1}"],
    ["Star Wars:Episode", 1999, "Star Wars-Episode (1999) {tmdb-1}"],
    ["What/If? <A>|B", 2020, "WhatIf AB (2020) {tmdb-1}"],
    ["Title... ", 2020, "Title (2020) {tmdb-1}"],
    ["Amélie", 2001, "Amélie (2001) {tmdb-1}"],
  ])("%s", (name, year, want) =>
    expect(movieFolder({ ...dune, name, year, tmdbId: 1 })).toBe(want),
  );

  test("a Series is tagged with its TheTVDB id, and either needs its id", () => {
    expect(
      seriesFolder({
        name: "Dark",
        year: 2017,
        tvdbId: 334824,
        originalLanguage: "deu",
      }),
    ).toBe("Dark (2017) {tvdb-334824}");
    expect(() => movieFolder({ ...dune, tmdbId: null })).toThrow(NamingError);
    expect(() => seriesFolder(dune)).toThrow(NamingError);
    expect([0, 1, 12].map(seasonFolder)).toEqual([
      "Specials",
      "Season 01",
      "Season 12",
    ]);
  });
});

describe("Movie file names", () => {
  test("every bracket, in order", () => {
    const f = facts({
      release: rel("Bluray-2160p Remux", { version: 2, edition: "Extended" }),
      probe: probed({
        hdr: "Dolby Vision",
        videoCodec: "hevc",
        audio: [track("truehd", 8, { language: "eng", default: true })],
      }),
      languages: ["eng", "deu"],
    });
    expect(movieFileName(dune, f, ".mkv")).toBe(
      `${folder} - [Bluray-2160p Remux Proper][Extended][German DL][TrueHD 7.1][Dolby Vision][h265]-GRP.mkv`,
    );
  });

  test("a Repack, and no group", () => {
    expect(
      movieFileName(
        dune,
        facts({ release: rel("WEBDL-1080p", { version: 2, isRepack: true }) }),
        ".mkv",
      ),
    ).toBe(`${folder} - [WEBDL-1080p Repack]-GRP.mkv`);
    expect(
      movieFileName(
        dune,
        facts({ release: rel("Bluray-1080p", { group: "" }) }),
        ".mkv",
      ),
    ).toBe(`${folder} - [Bluray-1080p].mkv`);
  });

  test.each<[string, Partial<Info>, string]>([
    [
      "the default track over the first",
      {
        videoCodec: "h264",
        audio: [track("ac3", 2), track("dts", 6, { default: true })],
      },
      "[DTS 5.1][h264]",
    ],
    [
      "the first track when none is default",
      { videoCodec: "h264", audio: [track("aac", 2), track("ac3", 6)] },
      "[AAC 2.0][h264]",
    ],
    ["EAC3 7.1", { audio: [track("eac3", 8)] }, "[EAC3 7.1]"],
    ["PCM", { audio: [track("pcm_s24le", 2)] }, "[PCM 2.0]"],
    ["AV1 and HLG", { videoCodec: "av1", hdr: "HLG" }, "[HLG][AV1]"],
  ])("audio and video from the probe: %s", (_, info, want) => {
    expect(movieFileName(dune, facts({ probe: probed(info) }), ".mkv")).toBe(
      `${folder} - [Bluray-1080p]${want}-GRP.mkv`,
    );
  });

  // The Primary and Original Language are matched against the probed audio; other tracks are ignored.
  test.each<[string, string, string[], string]>([
    ["deu", "eng", ["deu", "eng"], "[German DL]"],
    ["fra", "eng", ["fra", "eng"], "[French MULTi]"],
    ["eng", "deu", ["eng", "deu"], "[English DUAL]"],
    ["deu", "eng", ["eng", "deu", "spa"], "[German DL]"],
    ["deu", "eng", ["deu"], "[German]"],
    ["eng", "eng", ["eng"], "[English]"],
    ["deu", "jpn", ["jpn"], "[Japanese]"],
    ["deu", "jpn", ["xyz", "ita"], "[Italian]"],
    ["deu", "jpn", ["xyz"], ""],
    ["deu", "", ["eng"], "[English]"],
  ])(
    "primary %s, original %s, probed %j",
    (primary, originalLanguage, languages, want) => {
      expect(
        movieFileName(
          { ...dune, originalLanguage },
          facts({ primary, languages }),
          ".mkv",
        ),
      ).toBe(`${folder} - [Bluray-1080p]${want}-GRP.mkv`);
    },
  );

  test("a long title is cut on a word so that the name keeps its brackets and id within 255 bytes", () => {
    const name = movieFileName(
      { ...dune, name: long, tmdbId: 1 },
      facts({ languages: ["deu", "eng"] }),
      ".mkv",
    );
    const tail = " (2021) {tmdb-1} - [Bluray-1080p][German DL]-GRP.mkv";
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
    expect(name.endsWith(tail)).toBe(true);
    expect(long.startsWith(name.slice(0, -tail.length))).toBe(true);
    expect(name.slice(0, -tail.length).endsWith("abcdefghi")).toBe(true);
  });

  test("the file starts with the folder name when both fit, and characters are never cut apart", () => {
    const named = { ...dune, name: "abcdefghi ".repeat(15).trim(), tmdbId: 1 };
    expect(
      movieFileName(named, facts(), ".mkv").startsWith(
        `${movieFolder(named)} - `,
      ),
    ).toBe(true);
    const umlauts = movieFileName(
      { ...named, name: "Äö Ü".repeat(80) },
      facts(),
      ".mkv",
    );
    expect(umlauts).not.toContain("\uFFFD");
    expect(Buffer.byteLength(umlauts)).toBeLessThanOrEqual(255);
  });

  test("what cannot be named is refused", () => {
    expect(() =>
      movieFileName(
        dune,
        facts({ release: rel("Bluray-1080p", { edition: "x".repeat(300) }) }),
        ".mkv",
      ),
    ).toThrow(NamingError);
    expect(() => movieFileName({ ...dune, name: "" }, facts(), ".mkv")).toThrow(
      NamingError,
    );
    expect(() => movieFileName(dune, facts(), "mkv")).toThrow(NamingError);
  });
});

test("episode file names carry no episode title", () => {
  const dark: NamedTitle = {
    name: "Dark",
    year: 2017,
    tvdbId: 334824,
    originalLanguage: "deu",
  };
  const f = facts({
    release: rel("WEBDL-1080p"),
    probe: probed({ videoCodec: "h264", audio: [track("eac3", 6)] }),
    languages: ["deu"],
  });
  const tail = "[WEBDL-1080p][German][EAC3 5.1][h264]-GRP.mkv";
  expect(
    episodeFileName(dark, { season: 1, first: 1, last: 1 }, f, ".mkv"),
  ).toBe(`Dark (2017) - S01E01 - ${tail}`);
  expect(
    episodeFileName(dark, { season: 1, first: 1, last: 2 }, f, ".mkv"),
  ).toBe(`Dark (2017) - S01E01-E02 - ${tail}`);
  expect(
    episodeFileName(dark, { season: 0, first: 3, last: 3 }, f, ".mkv"),
  ).toBe(`Dark (2017) - S00E03 - ${tail}`);
  expect(() =>
    episodeFileName(dark, { season: 1, first: 2, last: 1 }, f, ".mkv"),
  ).toThrow(NamingError);
});

test("subtitle file names", () => {
  const none = () => false;
  expect(subtitleFileName("v", "deu", false, false, ".srt", none)).toBe(
    "v.deu.srt",
  );
  expect(subtitleFileName("v", "eng", true, true, ".srt", none)).toBe(
    "v.eng.forced.sdh.srt",
  );
  expect(subtitleFileName("v", "", false, false, ".srt", none)).toBe(
    "v.und.srt",
  );
  expect(
    subtitleFileName("v", "", false, false, ".srt", (n) =>
      ["v.und.srt", "v.und.2.srt"].includes(n),
    ),
  ).toBe("v.und.3.srt");
  expect(
    subtitleFileName(
      "v",
      "deu",
      true,
      false,
      ".srt",
      (n) => n === "v.deu.forced.srt",
    ),
  ).toBe("v.deu.forced.2.srt");
});
