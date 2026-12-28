import { expect, test } from "bun:test";
import { createContext } from "../../src/imports/context.ts";
import { createRescorer } from "../../src/imports/rescore.ts";
import { createLibrary } from "../../src/library/service.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { clip, harness, prober } from "./harness.ts";

const release = "Paddington.2014.1080p.BluRay.x264-GRP";

test("a file the Profile no longer accepts becomes a misfit, and a new Score is logged", async () => {
  const h = harness();
  const id = h.movie();
  await h.importer.import(h.job(id, release, { "m.mkv": clip() }));
  h.db.run("UPDATE files SET score = -5");
  const version = h.versionOf(id);
  expect(
    h.byHand(() => h.rescorer.version(id, version, "a test")),
  ).toMatchObject({ up: 1, down: 0, wanted: [] });
  h.db.run(
    `UPDATE files SET probe = replace(probe, '"language":"eng"', '"language":"fra"')`,
  );
  expect(h.byHand(() => h.rescorer.all("a test"))).toMatchObject({
    wanted: ["Paddington"],
  });
  expect(h.rows()[0]!.misfit).toBe(1);
  expect(h.events().map((e) => e.kind)).toEqual(
    expect.arrayContaining(["file_rescored", "file_misfit"]),
  );
});

test("a Profile edit and a new Primary Language re-score, and a re-score that fails takes the change back", async () => {
  const h = harness();
  const calls: [string, string | undefined][] = [];
  let fails = false;
  const profiles = createProfiles({
    store: h.store,
    history: h.history,
    snapshot: () => embeddedSnapshot(),
    changed: (why, key) => {
      if (fails) throw new Error("no");
      calls.push([why, key]);
    },
  });
  h.byHand(() => profiles.patch("hd-primary", { originalLanguage: "accept" }));
  h.byHand(() => profiles.patch("hd-primary", { enabled: true }));
  h.byHand(() => profiles.setRegion({ release_date_country: "AT" }));
  h.byHand(() => profiles.setRegion({ primary_language: "de" }));
  expect(calls).toEqual([
    [expect.stringContaining("was edited"), "hd-primary"],
    ["the Primary Language changed", undefined],
  ]);
  fails = true;
  expect(() =>
    h.byHand(() =>
      profiles.patch("hd-primary", { originalLanguage: "reject" }),
    ),
  ).toThrow("no");
  expect(profiles.get("hd-primary").originalLanguage).toBe("accept");
  expect(() =>
    h.byHand(() => profiles.setRegion({ primary_language: "fr" })),
  ).toThrow("no");
  expect(profiles.primaryLanguage()).toBe("de");
});

test("switching a Version’s Profile re-scores its file, and the Profile counts what is below its Cutoff", async () => {
  const h = harness();
  const context = createContext({
    store: h.store,
    history: h.history,
    profiles: h.profiles,
    prober,
    placeholders: () => {},
  });
  const rescorer = createRescorer(context);
  const switched: number[] = [];
  const library = createLibrary({
    store: h.store,
    history: h.history,
    profiles: h.profiles,
    switched: (_, versionId) => switched.push(versionId),
    formats: rescorer.formats,
  });
  const id = h.movie();
  await h.importer.import(h.job(id, release, { "m.mkv": clip() }));
  h.byHand(() => library.putVersion(id, "hd", "any-primary"));
  expect(switched).toEqual([h.versionOf(id)]);
  expect(rescorer.belowCutoff().size).toBe(0);
  h.byHand(() =>
    h.profiles.patch("any-primary", {
      overlay: {
        upgradeUntil: 100000,
        movie: {},
        series: {},
        movieSize: { min: 0, max: 0 },
        episodeSize: { min: 0, max: 0 },
      },
    }),
  );
  expect(rescorer.belowCutoff().get("any-primary")).toBe(1);
  expect(library.detail(id).versions.hd!.file).toMatchObject({
    quality: "Bluray-1080p",
    languages: ["English"],
    video_codec: "H.264",
    audio_channels: "5.1",
    release_group: "GRP",
  });
});
