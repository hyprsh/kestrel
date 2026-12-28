import { describe, expect, test } from "bun:test";
import { Problem } from "../../src/api/problem.ts";
import { createProfiles, recipeName } from "../../src/profiles/service.ts";
import type { Overlay } from "../../src/scoring/profile.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { asPerson, setup, use } from "./setup.ts";

/** The field and message a call is refused with. */
function refusal(run: () => unknown): {
  status: number;
  field?: string;
  message: string;
} {
  try {
    asPerson(run);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    return {
      status: error.status,
      field: error.extra.errors?.[0]?.field,
      message: error.detail,
    };
  }
  throw new Error("not refused");
}

describe("a fresh install", () => {
  test("has the six builtin Profiles, and no Version defaults until setup chooses them", () => {
    const { profiles } = setup();
    expect(
      profiles
        .list()
        .map((p) => [
          p.name,
          p.resolution,
          p.any,
          p.languageRule,
          p.originalLanguage,
          p.enabled,
          p.custom,
        ]),
    ).toEqual([
      ["HD", "hd", false, "primary", "offer", true, false],
      ["HD Original", "hd", false, "original", "reject", true, false],
      ["Any", "hd", true, "primary", "offer", true, false],
      ["Any Original", "hd", true, "original", "reject", true, false],
      ["4K", "uhd", false, "primary", "offer", true, false],
      ["4K Original", "uhd", false, "original", "reject", true, false],
    ]);
    expect(profiles.defaults()).toEqual({
      movie: { hd: null, uhd: null },
      series: { hd: null, uhd: null },
    });
  });

  test("is not seeded again at the next start", () => {
    const { store, history, profiles } = setup();
    asPerson(() => profiles.setDefaults({ movie: { hd: "any-primary" } }));
    const again = createProfiles({
      store,
      history,
      snapshot: embeddedSnapshot,
    });
    expect(again.list()).toHaveLength(6);
    expect(again.defaults().movie.hd).toBe("any-primary");
  });
});

describe("changing a Profile", () => {
  test("an Original-Language Profile has no Original-Language choice", () => {
    const { profiles } = setup();
    expect(
      refusal(() =>
        profiles.patch("hd-original", { originalLanguage: "accept" }),
      ),
    ).toMatchObject({ status: 422, field: "original_language" });
    expect(
      asPerson(() =>
        profiles.patch("hd-primary", { originalLanguage: "accept" }),
      ).originalLanguage,
    ).toBe("accept");
  });

  test("an unknown key is not found", () => {
    expect(refusal(() => setup().profiles.patch("nope", {})).status).toBe(404);
  });

  test("a default cannot be disabled or deleted", () => {
    const { profiles } = setup();
    asPerson(() => profiles.setDefaults({ series: { hd: "hd-primary" } }));
    expect(
      refusal(() => profiles.patch("hd-primary", { enabled: false })).status,
    ).toBe(409);
    const copy = asPerson(() => profiles.copy("Mine", "hd-primary"));
    asPerson(() => profiles.setDefaults({ movie: { hd: copy.key } }));
    expect(refusal(() => profiles.remove(copy.key)).status).toBe(409);
  });

  test("a change that changes nothing is not logged", () => {
    const { history, profiles } = setup();
    asPerson(() => profiles.patch("hd-primary", {}));
    asPerson(() =>
      profiles.patch("hd-primary", { enabled: true, name: "HD", overlay: {} }),
    );
    expect(history.list()).toEqual([]);
  });

  test("only a custom Profile is renamed, to a free name", () => {
    const { profiles } = setup();
    expect(
      refusal(() => profiles.patch("hd-primary", { name: "Mine" })).field,
    ).toBe("name");
    const copy = asPerson(() => profiles.copy("Mine", "hd-primary"));
    for (const name of ["", "x".repeat(41), "hd"])
      expect(refusal(() => profiles.patch(copy.key, { name })).field).toBe(
        "name",
      );
    expect(
      asPerson(() => profiles.patch(copy.key, { name: " Kids " })).name,
    ).toBe("Kids");
  });
});

describe("what the household sets on top of TRaSH", () => {
  const ladder = (profiles: ReturnType<typeof setup>["profiles"]) =>
    profiles.resolve(profiles.get("hd-primary"))!.sets.movie!.ladder;

  test("is saved and read back", () => {
    const { profiles } = setup();
    const overlay: Overlay = {
      minScore: 10,
      upgradeUntil: 2000,
      movie: {
        qualities: [{ name: "WEBDL-1080p", accepted: true }],
        cutoff: "WEBDL-1080p",
      },
      series: {},
      movieSize: { min: 1, max: 2 },
      episodeSize: { min: 0, max: 5 },
    };
    expect(
      asPerson(() => profiles.patch("hd-primary", { overlay })).overlay,
    ).toEqual(overlay);
  });

  test("a list that is TRaSH's own is stored as none", () => {
    const { profiles } = setup();
    const saved = asPerson(() =>
      profiles.patch("hd-primary", {
        overlay: { movie: { qualities: ladder(profiles) } },
      }),
    );
    expect(saved.overlay.movie).toEqual({});
  });

  test("can still be taken off once the Language has made it invalid", () => {
    const { profiles } = setup();
    asPerson(() => profiles.setRegion({ primary_language: "de" }));
    asPerson(() =>
      profiles.patch("hd-primary", {
        overlay: { series: { cutoff: "Bluray-1080p" } },
      }),
    );
    asPerson(() => profiles.setRegion({ primary_language: "en" }));
    expect(
      asPerson(() => profiles.patch("hd-primary", { overlay: {} })).overlay
        .series,
    ).toEqual({});
  });

  test("is refused when it contradicts itself", () => {
    const { profiles } = setup();
    const no = (overlay: Overlay) =>
      refusal(() => profiles.patch("hd-primary", { overlay })).field;
    const q = (name: string, accepted = true) => ({ name, accepted });
    expect(no({ movieSize: { min: 2, max: 1 } })).toBe("overlay.movie_size");
    expect(no({ movie: { qualities: [q("Bluray-9000p")] } })).toBe(
      "overlay.movies.qualities",
    );
    expect(
      no({ movie: { qualities: [q("WEBDL-1080p"), q("WEBDL-1080p")] } }),
    ).toBe("overlay.movies.qualities");
    expect(
      no({
        series: { qualities: ladder(profiles).map((x) => q(x.name, false)) },
      }),
    ).toContain("overlay.series");
    expect(no({ movie: { cutoff: "Remux-1080p" } })).toBe(
      "overlay.movies.cutoff",
    );
  });
});

describe("custom Profiles", () => {
  test("a copy takes the recipe and the settings, and starts enabled", () => {
    const { profiles } = setup();
    asPerson(() =>
      profiles.patch("4k-primary", {
        originalLanguage: "accept",
        overlay: { minScore: 5 },
      }),
    );
    const copy = asPerson(() => profiles.copy("Mine", "4k-primary"));
    expect(copy).toMatchObject({
      name: "Mine",
      resolution: "uhd",
      custom: true,
      enabled: true,
      originalLanguage: "accept",
      overlay: { minScore: 5 },
    });
    expect(copy.key).toStartWith("custom-");
    expect(refusal(() => profiles.copy("mine", "4k-primary")).field).toBe(
      "name",
    );
    expect(refusal(() => profiles.copy("Other", "nope")).status).toBe(404);
  });

  test("only an unused custom Profile is deleted", () => {
    const { store, profiles } = setup();
    expect(refusal(() => profiles.remove("any-primary")).field).toBe("key");
    const copy = asPerson(() => profiles.copy("Mine", "hd-primary"));
    use(store, copy.key);
    expect(refusal(() => profiles.remove(copy.key)).status).toBe(409);
    store.db.run("DELETE FROM versions");
    asPerson(() => profiles.remove(copy.key));
    expect(profiles.list()).toHaveLength(6);
  });
});

describe("recipes", () => {
  test("are suggested until there is a Profile for them", () => {
    const { profiles } = setup();
    const names = profiles.suggestions().map((s) => s.name);
    expect(names).toContain("4K Remux");
    expect(names).toContain("HD German");
    expect(names).not.toContain("HD");
    expect(names).not.toContain("HD English"); // English is the Primary Language: that is "HD"
    asPerson(() =>
      profiles.add({
        releaseFamily: "remux-web",
        resolution: "uhd",
        any: false,
        languageRule: "primary",
      }),
    );
    expect(profiles.suggestions().map((s) => s.name)).not.toContain("4K Remux");
  });

  test("are added once, and only where TRaSH backs them", () => {
    const { profiles } = setup();
    const sqp = asPerson(() =>
      profiles.add({
        releaseFamily: "sqp",
        resolution: "hd",
        any: false,
        languageRule: "primary",
      }),
    );
    expect(sqp).toMatchObject({ name: "SQP 1080p", originalLanguage: "offer" });
    expect(Object.keys(profiles.resolve(sqp)!.sets)).toEqual(["movie"]);
    expect(
      refusal(() =>
        profiles.add({
          releaseFamily: "sqp",
          resolution: "hd",
          any: false,
          languageRule: "en",
        }),
      ).status,
    ).toBe(409);
    expect(
      refusal(() =>
        profiles.add({
          releaseFamily: "web",
          resolution: "hd",
          any: false,
          languageRule: "de",
        }),
      ).field,
    ).toBe("release_family");
    expect(
      refusal(() =>
        profiles.add({
          releaseFamily: "bluray-web",
          resolution: "uhd",
          any: true,
          languageRule: "primary",
        }),
      ).field,
    ).toBe("release_family");
  });

  test("are named by what they are", () => {
    expect(
      recipeName({
        releaseFamily: "web",
        resolution: "uhd",
        any: false,
        languageRule: "original",
      }),
    ).toBe("WEB 2160p Original");
    expect(
      recipeName({
        releaseFamily: "bluray-web",
        resolution: "hd",
        any: true,
        languageRule: "fr",
      }),
    ).toBe("Any French");
  });
});

describe("Version defaults", () => {
  test("take a Profile of their resolution that applies to the kind, or off", () => {
    const { profiles } = setup();
    expect(
      asPerson(() =>
        profiles.setDefaults({
          movie: { hd: "hd-primary", uhd: "4k-primary" },
        }),
      ),
    ).toEqual({
      movie: { hd: "hd-primary", uhd: "4k-primary" },
      series: { hd: null, uhd: null },
    });
    const no = (patch: Parameters<typeof profiles.setDefaults>[0]) =>
      refusal(() => profiles.setDefaults(patch));
    expect(no({ movie: { uhd: "hd-primary" } })).toMatchObject({
      field: "movie.uhd",
      message: "That is not a UHD Profile",
    });
    expect(no({ movie: { hd: "nope" } }).field).toBe("movie.hd");
    const sqp = asPerson(() =>
      profiles.add({
        releaseFamily: "sqp",
        resolution: "hd",
        any: false,
        languageRule: "primary",
      }),
    );
    expect(no({ series: { hd: sqp.key } }).field).toBe("series.hd");
    asPerson(() => profiles.patch(sqp.key, { enabled: false }));
    expect(no({ movie: { hd: sqp.key } }).field).toBe("movie.hd");
  });
});

describe("the Primary Language", () => {
  test("brings its release-date country, unless one is named", () => {
    const { profiles } = setup();
    expect(profiles.region()).toEqual({
      primary_language: "en",
      release_date_country: "US",
    });
    expect(
      profiles.setRegion({ primary_language: "de" }).release_date_country,
    ).toBe("DE");
    expect(
      profiles.setRegion({ release_date_country: "AT" }).release_date_country,
    ).toBe("AT");
    expect(
      profiles.setRegion({ primary_language: "de" }).release_date_country,
    ).toBe("AT");
    expect(
      refusal(() => profiles.setRegion({ release_date_country: "austria" }))
        .field,
    ).toBe("release_date_country");
  });

  test("moves every Profile to the TRaSH profiles of that language, keeping what was set", () => {
    const { profiles } = setup();
    asPerson(() => profiles.patch("hd-primary", { overlay: { minScore: 7 } }));
    asPerson(() => profiles.setRegion({ primary_language: "de" }));
    const set = profiles.resolve(profiles.get("hd-primary"))!.sets.series!;
    expect([set.backing, set.minScore]).toEqual(["german-hd-bluray-web", 7]);
  });

  test("is refused while a Profile in use would have no TRaSH profile for its kind", () => {
    const { store, profiles } = setup();
    const web = asPerson(() =>
      profiles.add({
        releaseFamily: "web",
        resolution: "hd",
        any: false,
        languageRule: "primary",
      }),
    );
    use(store, web.key, "series");
    expect(
      refusal(() => profiles.setRegion({ primary_language: "de" })).field,
    ).toBe("primary_language");
    expect(profiles.primaryLanguage()).toBe("en");
  });

  test("disables an unused Profile it leaves without any, which then cannot be enabled", () => {
    const { profiles } = setup();
    const web = asPerson(() =>
      profiles.add({
        releaseFamily: "web",
        resolution: "hd",
        any: false,
        languageRule: "primary",
      }),
    );
    asPerson(() => profiles.setRegion({ primary_language: "de" }));
    expect(profiles.get(web.key).enabled).toBe(false);
    expect(
      refusal(() => profiles.patch(web.key, { enabled: true })).field,
    ).toBe("enabled");
    expect(refusal(() => profiles.copy("Mine", web.key)).field).toBe(
      "copy_from",
    );
  });
});
