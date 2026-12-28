import { describe, expect, it } from "bun:test";
import { queueItem } from "../test/queue";
import { episode } from "../test/series";
import { expandCodes, grabOf, grabsByEpisode } from "./cellDetail";

const ep = (over = {}) =>
  episode(1, 5, 5, "Dead Freight", { air_date: "2026-10-28", ...over });

describe("grabsByEpisode", () => {
  it("finds the Grab of an episode by Slot and code, of the one Title only", () => {
    const grab = queueItem({
      title_id: 7,
      slot: "hd",
      episodes: ["S05E05", "S05E06"],
    });
    const grabs = grabsByEpisode(
      [
        grab,
        queueItem({
          title_id: 8,
          slot: "hd",
          episodes: ["S05E05"],
          grab_id: 2,
        }),
      ],
      7,
    );
    expect(grabOf(grabs, "hd", ep())).toBe(grab);
    expect(grabOf(grabs, "uhd", ep())).toBeUndefined();
  });

  it("spells out the run of a season pack, so each covered cell gets the Grab’s percentage and time left", () => {
    const grab = queueItem({
      title_id: 7,
      slot: "hd",
      episodes: ["S05E01-E16"],
      bytes_total: 100,
      bytes_left: 60,
      eta: 780,
    });
    const grabs = grabsByEpisode([grab], 7);
    expect(grabOf(grabs, "hd", ep())).toBe(grab);
    expect(grabOf(grabs, "hd", ep({ number: 16 }))).toBe(grab);
    expect(grabOf(grabs, "hd", ep({ number: 17 }))).toBeUndefined();
  });
});

describe("expandCodes", () => {
  it("spells out a run and keeps single codes", () => {
    expect(expandCodes(["S05E09-E11", "S02E03"])).toEqual([
      "S05E09",
      "S05E10",
      "S05E11",
      "S02E03",
    ]);
  });
});
