// Names come from indexers, and a running RegExp cannot be stopped.
import { expect, spyOn, test } from "bun:test";
import {
  cleanMovieTitle,
  MAX_NAME_LENGTH,
  parse,
  parseLanguages,
  parseMedia,
  parsePath,
  parseQuality,
  releaseGroup,
  releaseGroupSeries,
} from "../../src/release/index.ts";

const name = (length: number) =>
  "A.Movie.2020." +
  "a.".repeat(length).slice(0, length - "A.Movie.2020.1080p.WEB-GRP".length) +
  "1080p.WEB-GRP";

test("a name over the cap is not read", () => {
  expect(parse(name(MAX_NAME_LENGTH), "movie")).not.toBeNull();
  const long = name(MAX_NAME_LENGTH + 1);
  expect(parse(long, "movie")).toBeNull();
  expect(parsePath(long, "movie")).toBeNull();
  expect(releaseGroup(long)).toBe("");
  expect(releaseGroupSeries(long)).toBe("");
  expect(parseQuality("movie", long).quality.name).toBe("Unknown");
  expect(parseLanguages(`German.${long}`).map((l) => l.name)).toEqual([
    "Unknown",
  ]);
  expect(parseMedia(`x264.${long}`).videoCodec).toBe("");
  expect(cleanMovieTitle(long)).toBe(long);
});

// without engine.ts's deadline each of these takes seconds
test.each([
  `Show S01E01 ${"E01-".repeat(122)}`,
  "1.1".repeat(170),
  `[SubGroup] ${"1.1".repeat(80)}!`,
  "Ü ".repeat(250),
  "[a] ".repeat(120),
])("a crafted name does not stall the parser: %.20s", (hostile) => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const start = performance.now();
  parse(hostile, "movie");
  parse(hostile, "series");
  expect(performance.now() - start).toBeLessThan(2000);
  warn.mockRestore();
});
