// Media attributes, and what the upstream suites leave out.
import { expect, test } from "bun:test";
import {
  hasMultipleLanguages,
  isoOf,
  lang,
  languageByIso,
  languageByName,
  parse,
  parseFolder,
  parseMedia,
  parsePath,
  qualities,
} from "../../src/release/index.ts";
import { allPatterns } from "../../src/release/patterns.ts";

test.each([
  [
    "Breaking.Bad.S01E01.1080p.WEB-DL.DD5.1.H.264-NTb",
    "H.264",
    "",
    "DD",
    "5.1",
  ],
  [
    "Movie.2019.1080p.BluRay.x264.DTS-HD.MA.5.1-GRP",
    "H.264",
    "",
    "DTS-HD MA",
    "5.1",
  ],
  [
    "Movie.2019.2160p.UHD.BluRay.x265.HDR10.TrueHD.Atmos.7.1-GRP",
    "H.265",
    "HDR10",
    "TrueHD Atmos",
    "7.1",
  ],
  [
    "Show.S02E03.2160p.WEB-DL.DDP5.1.Atmos.DV.HDR.H.265-FLUX",
    "H.265",
    "Dolby Vision HDR",
    "DDP Atmos",
    "5.1",
  ],
  ["Show.S02E03.2160p.WEB-DL.DD+5.1.HEVC-GRP", "H.265", "", "DDP", "5.1"],
  [
    "Show.S02E03.2160p.WEB-DL.DD+.7.1.DV.HDR10Plus.HEVC-GRP",
    "H.265",
    "Dolby Vision HDR10+",
    "DDP",
    "7.1",
  ],
  ["Show.S01E01.720p.HDTV.x264.AAC2.0-GRP", "H.264", "", "AAC", "2.0"],
  ["Show S01E01 1080p AMZN WEB-DL EAC3 5.1 AVC", "H.264", "", "DDP", "5.1"],
  [
    "Movie.1999.1080p.BluRay.REMUX.AVC.DTS-HD.MA.7.1-GRP",
    "H.264",
    "",
    "DTS-HD MA",
    "7.1",
  ],
  [
    "Movie.2021.2160p.WEB-DL.DV.H265.OPUS.2.0-GRP",
    "H.265",
    "Dolby Vision",
    "Opus",
    "2.0",
  ],
  ["Movie.2021.1080p.WEB.AV1.FLAC.2.0-GRP", "AV1", "", "FLAC", "2.0"],
  ["Movie.2010.1080p.HLG.HEVC.AC3.5.1-GRP", "H.265", "HLG", "DD", "5.1"],
  ["Old.Movie.1995.DVDRip.XviD.MP3-GRP", "XviD", "", "MP3", ""],
  ["Movie.2005.1080p.BluRay.VC-1.DTS-X.7.1-GRP", "VC-1", "", "DTS:X", "7.1"],
  ["Movie.2012.480p.DVD.MPEG-2.DD2.0-GRP", "MPEG-2", "", "DD", "2.0"],
  ["Movie.2012.1080p.HDRip.x264-GRP", "H.264", "", "", ""],
  ["Plain.Movie.2012.1080p.WEB-DL-GRP", "", "", "", ""],
  ["Movie.5.1.2012.1080p-GRP", "", "", "", ""],
])("media of %s", (name, videoCodec, hdr, audioCodec, audioChannels) => {
  expect(parseMedia(name)).toEqual({
    videoCodec,
    hdr,
    audioCodec,
    audioChannels,
  });
});

test("a parse carries the media, of the whole path too", () => {
  expect(
    parse("Breaking.Bad.S01E01.1080p.WEB-DL.DD5.1.H.264-NTb", "series"),
  ).toMatchObject({
    videoCodec: "H.264",
    audioCodec: "DD",
    audioChannels: "5.1",
  });
  const movie = parsePath(
    "Movies/Dune (2021)/Dune.2021.2160p.WEB-DL.DV.HDR10.DDP5.1.Atmos.H.265-GRP.mkv",
    "movie",
  );
  expect(movie).toMatchObject({
    videoCodec: "H.265",
    hdr: "Dolby Vision HDR10",
    audioCodec: "DDP Atmos",
    audioChannels: "5.1",
  });
});

test("a MULTi token", () => {
  expect(
    hasMultipleLanguages("Intouchables.2011.MULTi.VFF.1080p.BluRay.x264-GRP"),
  ).toBeTrue();
  expect(
    hasMultipleLanguages("Multiplex.2011.1080p.BluRay.x264-GRP"),
  ).toBeFalse();
});

test.each([
  ["Movie.2005.CD1.DVDRip.XviD-GRP", 1],
  ["Movie.2005.CD2.DVDRip.XviD-GRP", 2],
  ["Movie.CD2.2005.DVDRip.XviD-GRP", 2],
  ["Movie.2005.Disc.2.DVDRip.XviD-GRP", 2],
  ["Movie.2005.1080p.BluRay.x264-GRP", 0],
  ["Discovery.2005.1080p.BluRay.x264-GRP", 0],
])("the part of %s", (name, part) =>
  expect(parse(name, "movie")!.part ?? 0).toBe(part),
);

test("a folder name may start with the year", () => {
  expect(parse("(1995) Movie Name", "movie")).toBeNull();
  expect(parseFolder("(1995) Movie Name", "movie")).toMatchObject({
    titles: ["Movie Name"],
    year: 1995,
  });
});

test("languages by name and ISO code", () => {
  expect(languageByName(" german ")).toEqual(lang("German"));
  expect(languageByName("Klingon")).toEqual(lang("Unknown"));
  expect(languageByIso("DE")).toEqual(lang("German"));
  expect(languageByIso("")).toEqual(lang("Unknown"));
  expect([
    isoOf(lang("Norwegian")),
    isoOf(lang("German")),
    isoOf(lang("Unknown")),
  ]).toEqual(["no", "de", ""]);
});

test("the qualities of a kind leave out Unknown and cinema copies", () => {
  const names = qualities("movie").map((q) => q.name);
  for (const name of ["Unknown", "CAM", "TELESYNC", "TELECINE", "WORKPRINT"])
    expect(names).not.toContain(name);
});

test("every pattern compiles", () => {
  expect(allPatterns().length).toBeGreaterThanOrEqual(50);
  for (const rx of allPatterns()) expect(() => rx.compile()).not.toThrow();
});
