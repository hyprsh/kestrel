import type { QueueItem } from "../test/queue";
import { describe, expect, it } from "bun:test";
import { row, type FixtureSlot } from "../test/library";
import { shownSlots, stateLine } from "./rowState";

const now = Date.parse("2026-10-17T12:00:00Z");
const slot = (
  state: FixtureSlot["state"],
  long_missing = false,
): FixtureSlot => ({
  version_id: 1,
  profile: "hd-primary",
  state,
  long_missing,
});
const grab = (over: Partial<QueueItem> = {}): QueueItem => ({
  grab_id: 1,
  album: null,
  bytes_per_second: 0,
  title_id: 1,
  has_poster: false,
  version_id: 1,
  title: "x",
  year: null,
  kind: "movie",
  slot: "hd",
  episodes: [],
  episode_ids: [],
  release_name: "X.1080p-GRP",
  indexer: "Fake",
  from_youtube: false,
  size: 100,
  score: 0,
  phase: "downloading",
  phase_since: "2026-10-17T11:00:00Z",
  grabbed_at: "2026-10-17T11:00:00Z",
  bytes_total: 100,
  bytes_left: 36,
  eta: 360,
  is_upgrade: false,
  score_delta: null,
  stuck: null,
  checking: null,
  ...over,
});

describe("the state line of a Library row", () => {
  it("says how long a Long Missing Movie has been Wanted, in red", () => {
    const r = row(1, "Shore", "Shore", {
      slots: { hd: slot("wanted", true), uhd: null },
      wanted_since: "2026-07-13T12:00:00Z",
    });
    expect(stateLine(r, [], now)).toEqual({
      text: "Long Missing · Wanted for 96 days",
      tone: "error",
      short: "Long Missing · 96 d",
    });
  });

  it("says how long a Movie has been Wanted and when Kestrel last looked", () => {
    const r = row(1, "Cranes", "Cranes", {
      wanted_since: "2026-10-05T12:00:00Z",
      searched_at: "2026-10-01T12:00:00Z",
    });
    expect(stateLine(r, [], now)).toEqual({
      text: "Wanted for 12 days · last searched 16 d ago",
      tone: "warning",
      short: "Wanted · 12 d",
    });
  });

  it("follows a Movie's Grab with its Slot, progress and time left, and shows its dot downloading", () => {
    const r = row(1, "Orbit", "Orbit", {
      slots: { hd: slot("filled"), uhd: slot("wanted") },
    });
    const g = [grab({ slot: "uhd" })];
    expect(stateLine(r, g, now)).toEqual({
      text: "4K downloading · 64% · 6 min left",
      tone: "info",
      short: "4K downloading · 64%",
    });
    expect(shownSlots(r, g).find((v) => v.slot === "uhd")?.state).toBe(
      "downloading",
    );
    // An Upgrade leaves a filled dot filled.
    expect(
      shownSlots(r, [grab({ is_upgrade: true })]).find((v) => v.slot === "hd")
        ?.state,
    ).toBe("filled");
  });

  it("counts a Series' Wanted episodes by season, with those downloading", () => {
    const r = row(1, "Harbour", "Harbour", {
      kind: "series",
      wanted_episodes: { wanted: 3, long_missing: 0, seasons: [2] },
    });
    const g = [grab({ kind: "series", episodes: ["S02E04"] })];
    expect(stateLine(r, g, now)).toEqual({
      text: "S02: 3 Wanted, 1 downloading",
      tone: "warning",
      short: "S02: 3 Wanted · 1 \u2193",
    });
    const long = row(2, "Lantern", "Lantern", {
      kind: "series",
      wanted_episodes: { wanted: 6, long_missing: 2, seasons: [1, 2, 3, 4] },
    });
    expect(stateLine(long, [], now)).toEqual({
      text: "Long Missing · 4 seasons: 6 Wanted",
      tone: "error",
      short: "Long Missing · 6 Wanted",
    });
  });

  it("counts the episodes of a season pack's run as downloading, but never more than are Wanted", () => {
    const r = row(1, "Harbour", "Harbour", {
      kind: "series",
      wanted_episodes: { wanted: 6, long_missing: 0, seasons: [5] },
    });
    const pack = [
      grab({ kind: "series", episodes: ["S05E01-E16"], is_upgrade: true }),
    ];
    expect(stateLine(r, pack, now)).toEqual({
      text: "S05: 6 Wanted, 6 downloading",
      tone: "warning",
      short: "S05: 6 Wanted · 6 \u2193",
    });
    const run = [grab({ kind: "series", episodes: ["S05E09-E10"] })];
    expect(stateLine(r, run, now)).toEqual({
      text: "S05: 6 Wanted, 2 downloading",
      tone: "warning",
      short: "S05: 6 Wanted · 2 \u2193",
    });
  });

  it("names the episodes a Series Grab brings when nothing else is Wanted", () => {
    const r = row(1, "Copper", "Copper", {
      kind: "series",
      slots: { hd: slot("filled"), uhd: null },
      wanted_episodes: { wanted: 0, long_missing: 0, seasons: [] },
    });
    expect(
      stateLine(
        r,
        [
          grab({
            kind: "series",
            episodes: ["S03E07"],
            bytes_left: 59,
            eta: null,
          }),
        ],
        now,
      ),
    ).toEqual({ text: "S03E07 downloading · 41%", tone: "info" });
  });

  it("says what a Title that wants nothing holds", () => {
    const both = row(1, "Static", "Static", {
      slots: { hd: slot("filled"), uhd: slot("filled") },
      wanted_since: null,
      size: 3 * 1024 ** 3,
      added_at: "2026-01-01T00:00:00Z",
    });
    expect(stateLine(both, [], now, { size: true }).text).toBe(
      "HD & 4K · 3 GB",
    );
    const translated = row(2, "Salt and Iron", "Sel et fer", {
      slots: { hd: slot("filled"), uhd: null },
      wanted_since: null,
      added_at: "2026-10-16T12:00:00Z",
    });
    expect(stateLine(translated, [], now)).toEqual({
      text: "Sel et fer · added 1 d ago",
      tone: "quiet",
    });
    expect(
      stateLine(
        row(3, "Glass", "Glass", {
          slots: { hd: slot("unreleased"), uhd: null },
          wanted_since: null,
        }),
        [],
        now,
      ).text,
    ).toBe("Not out yet");
    expect(
      stateLine(
        row(4, "Wren", "Wren", {
          slots: { hd: slot("unmonitored"), uhd: null },
          wanted_since: null,
        }),
        [],
        now,
      ).text,
    ).toBe("Not monitored");
  });

  it("ranks Not monitored over Not out yet in the row and its Slots, and leaves a monitored one Not out yet", () => {
    const slots = { hd: slot("unreleased"), uhd: null };
    const off = row(1, "Saul", "Saul", {
      kind: "series",
      monitored: false,
      slots,
      wanted_since: null,
    });
    expect(stateLine(off, [], now).text).toBe("Not monitored");
    expect(shownSlots(off, []).map((v) => v.state)).toEqual(["unmonitored"]);
    const on = row(2, "Glass", "Glass", {
      monitored: true,
      slots,
      wanted_since: null,
    });
    expect(stateLine(on, [], now).text).toBe("Not out yet");
    expect(shownSlots(on, []).map((v) => v.state)).toEqual(["unreleased"]);
  });

  it("has a short form for the width a row may lack, and the full text to fall back on", () => {
    const w = row(2, "Cranes", "Cranes", { wanted_since: null });
    expect(stateLine(w, [], now).short).toBe("Wanted");
    // Holding lines have no short form: they are what the Title is, not a count to shorten.
    expect(
      stateLine(
        row(3, "Static", "Static", {
          slots: { hd: slot("filled"), uhd: null },
          wanted_since: null,
        }),
        [],
        now,
      ).short,
    ).toBeUndefined();
  });
});
