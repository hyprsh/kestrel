import { expect, test } from "bun:test";
import { isExtra } from "../../src/imports/files.ts";

test("a title with an extra word in it is not an extra", () => {
  for (const name of [
    "Show (2012) - S02E04 - Trailer Park [WEBDL-1080p][German]-GRP",
    "Show (2025) - S01E06 - Exit Interview [WEBDL-720p]-GRP",
    "Show (2025) - S02E03 - Expletive Deleted [WEBDL-1080p]-GRP",
    "Show - S01E13 - The Interview",
    "Show.S01E01.The.Interview.1080p",
    "The Interview (2014) - [Bluray-1080p]-GRP",
    "The.Interview.2014.1080p.BluRay-GRP",
    "Show - 1x02 - Exit Interview",
    "Show - 2008-01-20 - Exit Interview",
  ])
    expect([name, isExtra(name)]).toEqual([name, false]);
});

test("an extra is named after its video", () => {
  for (const name of [
    "Film (2019)-trailer",
    "Film (2019) - Trailer",
    "Film.2019.trailer.1080p",
    "Film-behindthescenes",
    "Show - S01E01 - Pilot-deleted",
    "Show.S01E01-interview",
  ])
    expect([name, isExtra(name)]).toEqual([name, true]);
});
