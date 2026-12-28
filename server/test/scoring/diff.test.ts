import { describe, expect, test } from "bun:test";
import { diffSnapshots } from "../../src/scoring/diff.ts";
import { englishHD, Fake, groupSpec, titleSpec } from "./fake.ts";

const named = (name: string) => ({ ...groupSpec(`^(${name})$`), name });

function base(): Fake {
  return new Fake()
    .cf(
      "radarr",
      "tier1",
      "WEB Tier 01",
      { default: 1700 },
      groupSpec("^(ABBIE)$"),
    )
    .cf("radarr", "x265", "x265 (HD)", { default: -10000 }, titleSpec("x265"))
    .profile("radarr", "hd-bluray-web", "hd", {
      "WEB Tier 01": "tier1",
      "x265 (HD)": "x265",
    })
    .profile("radarr", "remux-web-1080p", "remux", { "WEB Tier 01": "tier1" });
}

function changed(
  edit: (f: Fake) => void,
  used = [{ name: "HD", spec: englishHD }],
) {
  const next = base();
  edit(next);
  const diff = diffSnapshots(base().load(), next.load(), used);
  return {
    ...diff,
    texts: (op: string) =>
      diff.changes.filter((c) => c.op === op).map((c) => c.text),
  };
}

describe("what a TRaSH update changed", () => {
  test("a Score change is named under the Profile, and one in an unused TRaSH profile only counted", () => {
    const diff = changed((f) =>
      f.cf(
        "radarr",
        "tier1",
        "WEB Tier 01",
        { default: 1750 },
        groupSpec("^(ABBIE)$"),
      ),
    );
    expect(diff.texts("changed")).toEqual(["WEB Tier 01: 1700 → 1750 in HD"]);
    expect(diff.unused).toBe(1);
  });

  test("Custom Formats added and removed, by name", () => {
    const diff = changed((f) =>
      f
        .cf("radarr", "dv", "DV Boost", { default: 1000 }, titleSpec("DV"))
        .profile("radarr", "hd-bluray-web", "hd", {
          "WEB Tier 01": "tier1",
          "DV Boost": "dv",
        }),
    );
    expect(diff.texts("added")).toEqual(["Custom Format DV Boost in HD"]);
    expect(diff.texts("removed")).toEqual(["Custom Format x265 (HD) in HD"]);
  });

  test("a changed Custom Format is said in words", () => {
    const diff = changed((f) =>
      f
        .cf(
          "radarr",
          "tier1",
          "WEB Tier 01",
          { default: 1700 },
          named("ABBIE"),
          named("FLUX"),
        )
        .cf(
          "radarr",
          "x265",
          "x265 (HD)",
          { default: -10000 },
          titleSpec("x265", { required: true }),
        ),
    );
    expect(diff.texts("changed").sort()).toEqual([
      "WEB Tier 01 in HD: release group ABBIE added, release group FLUX added, release group s removed",
      "x265 (HD) in HD: condition s now required",
    ]);
  });

  test("a quality change has no effect where the household orders the qualities", () => {
    const own = {
      ...englishHD,
      overlay: {
        movie: { qualities: [{ name: "Bluray-1080p", accepted: true }] },
      },
    };
    const diff = changed(
      (f) => {
        const file = f.files["radarr/quality-profiles/hd-bluray-web.json"] as {
          items: { name: string }[];
        };
        file.items = file.items.filter((i) => i.name !== "WEBRip-1080p");
      },
      [
        { name: "HD", spec: englishHD },
        { name: "Mine", spec: own },
      ],
    );
    expect(diff.texts("removed")).toContain(
      "WEBRip-1080p removed from the qualities of HD",
    );
    expect(diff.texts("removed")).toContain(
      "WEBRip-1080p removed from the qualities of Mine (no effect: Mine sets its own qualities)",
    );
  });

  test("the same set has no changes", () => {
    expect(changed(() => {})).toMatchObject({ changes: [], unused: 0 });
  });
});
