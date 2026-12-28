// Which Custom Formats a Profile scores, and with what.
import { expect, test } from "bun:test";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import {
  englishHD,
  Fake,
  germanHD,
  groupSpec,
  judge,
  titleSpec,
} from "./fake.ts";

const WEB = "A.Movie.2020.1080p.WEB-DL.DD5.1.H264-ZETA";
const zeta = () =>
  new Fake().cf(
    "radarr",
    "aaa",
    "Zeta Group",
    { default: 100, german: 7 },
    groupSpec("^ZETA$"),
  );

test("the score is the sum, listed by name", () => {
  const snap = zeta()
    .cf(
      "radarr",
      "bbb",
      "Alpha Web",
      { default: 50 },
      titleSpec("\\bWEB[-_. ]?DL\\b"),
    )
    .cf("radarr", "ccc", "Never", { default: 9999 }, titleSpec("NEVERMATCHES"))
    .profile("radarr", "hd-bluray-web", "p1", {
      "Zeta Group": "aaa",
      "Alpha Web": "bbb",
      Never: "ccc",
    })
    .load();
  const v = judge(snap, englishHD, WEB);
  expect(v.score).toBe(150);
  expect(v.matched).toEqual([
    { id: "bbb", name: "Alpha Web", score: 50 },
    { id: "aaa", name: "Zeta Group", score: 100 },
  ]);
});

test("the profile’s score set wins", () => {
  const snap = zeta()
    .profile(
      "radarr",
      "hd-bluray-web",
      "p1",
      { "Zeta Group": "aaa" },
      { scoreSet: "german" },
    )
    .load();
  expect(judge(snap, englishHD, WEB).score).toBe(7);
});

test("default groups that include the profile apply, each format once", () => {
  const names = [
    "From Profile",
    "Required",
    "Default",
    "Optional",
    "Other Profile",
    "Non-Default",
    "No Flag",
  ];
  const fake = new Fake();
  names.forEach((name, i) =>
    fake.cf("radarr", `f${i}`, name, { default: 10 ** i }, titleSpec("1080p")),
  );
  const snap = fake
    .profile("radarr", "hd-bluray-web", "p1", { "From Profile": "f0" })
    .group("radarr", "applied", "true", { HD: "p1" }, [
      { trash_id: "f0", required: true },
      { trash_id: "f1", required: true },
      { trash_id: "f2", default: true },
      { trash_id: "f3", default: false },
    ])
    .group("radarr", "other", "true", { Other: "zzz" }, [
      { trash_id: "f4", required: true },
    ])
    .group("radarr", "opt-in", "false", { HD: "p1" }, [
      { trash_id: "f5", required: true },
    ])
    .group("radarr", "no-flag", undefined, { HD: "p1" }, [
      { trash_id: "f6", required: true },
    ])
    .load();
  const v = judge(snap, englishHD, WEB);
  expect(v.matched.map((m) => m.name)).toEqual([
    "Default",
    "From Profile",
    "Required",
  ]);
  expect(v.score).toBe(111);
});

test("German scores follow TRaSH’s German score set", () => {
  const score = (name: string) =>
    judge(embeddedSnapshot(), germanHD, name).score;
  expect(score("A.Movie.2020.1080p.WEB-DL.DDP5.1.H.264-CNY")).toBe(50 + 2100);
  expect(score("A.Movie.2020.German.1080p.WEB-DL.DDP5.1.H.264-CNY")).toBe(
    10000 + 50 + 2100,
  );
  expect(score("A.Movie.2020.German.DL.1080p.WEB-DL.DDP5.1.H.264-CNY")).toBe(
    11000 + 650 + 50 + 2100,
  );
});
