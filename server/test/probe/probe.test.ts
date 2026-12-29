import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classOf,
  durationPlausible,
  episodePlausible,
  ffprobe,
  normalizeLanguage,
  parseProbe,
  resolveLanguages,
} from "../../src/probe/probe.ts";

const fixture = async (name: string) =>
  parseProbe(await Bun.file(`${import.meta.dir}/testdata/${name}`).text());

describe("ffprobe output", () => {
  test("an HD file with German and English audio", async () => {
    const info = await fixture("hd_german_english.json");
    expect(info).toMatchObject({
      hasVideo: true,
      width: 1920,
      height: 1080,
      videoCodec: "h264",
      hdr: "",
      size: 7340032512,
      durationMs: 5412345,
    });
    expect(classOf(info)).toBe("hd");
    expect(info.audio).toEqual([
      {
        codec: "eac3",
        channels: 6,
        profile: expect.any(String),
        language: "deu",
        default: true,
      },
      {
        codec: "aac",
        channels: 2,
        profile: expect.any(String),
        language: "eng",
        default: false,
      },
    ]);
  });

  test("HDR10 and Dolby Vision, in 4K by width", async () => {
    const hdr10 = await fixture("uhd_hdr10.json");
    expect([classOf(hdr10), hdr10.hdr, hdr10.videoCodec]).toEqual([
      "uhd",
      "HDR10",
      "hevc",
    ]);
    const dovi = await fixture("uhd_dolby_vision.json");
    expect([classOf(dovi), dovi.hdr]).toEqual(["uhd", "Dolby Vision"]);
  });

  test("an untagged track has no language", async () => {
    expect(
      (await fixture("untagged_audio.json")).audio.map((t) => t.language),
    ).toEqual(expect.arrayContaining([""]));
  });
});

test("language codes are canonical", () => {
  expect(
    ["eng", "ENG", "ger", "fre", "und", ""].map(normalizeLanguage),
  ).toEqual(["eng", "eng", "deu", "fra", "", ""]);
});

test.each<[string, string[], string[], string[], boolean]>([
  [
    "a tagged track replaces the parsed language",
    ["eng"],
    ["deu"],
    ["deu"],
    false,
  ],
  [
    "every probed language, once, in track order",
    [],
    ["deu", "eng", "deu"],
    ["deu", "eng"],
    false,
  ],
  ["only untagged tracks", ["deu"], [""], ["deu"], true],
  ["no tracks", ["deu"], [], ["deu"], true],
  [
    "English only against another parsed language",
    ["deu"],
    ["eng"],
    ["deu"],
    true,
  ],
])("%s", (_, parsed, tracks, languages, inconclusive) => {
  const audio = tracks.map((language) => ({
    codec: "aac",
    channels: 2,
    profile: "",
    language,
    default: false,
  }));
  expect(resolveLanguages(parsed, audio)).toEqual({ languages, inconclusive });
});

test.each<[number, number | null, boolean]>([
  [90, 90, true],
  [45, 90, true],
  [44, 90, false],
  [20, 30, true],
  [45, null, true],
  [39, null, false],
])("%i minutes of a %p minute Movie", (minutes, runtime, plausible) => {
  expect(durationPlausible(minutes * 60_000, runtime)).toBe(plausible);
});

test.each<[number, number | null, boolean]>([
  [23, 45, true],
  // Segments of a half-hour slot.
  [5, 30, true],
  [7, 25, true],
  [9, null, true],
  [2, 30, false],
  [2, null, false],
  [1, 4, false],
  [2, 4, true],
  [4, 60, false],
  [30, 60, true],
])(
  "%i minutes of an episode of a %p minute Series",
  (minutes, runtime, plausible) => {
    expect(episodePlausible(minutes * 60_000, runtime)).toBe(plausible);
  },
);

test.skipIf(!Bun.which("ffmpeg") || !Bun.which("ffprobe"))(
  "a real file is probed with ffprobe",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "kestrel-probe-"));
    const path = join(dir, "clip.mkv");
    try {
      const made = Bun.spawnSync([
        "ffmpeg",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=1920x800:rate=5",
        "-f",
        "lavfi",
        "-i",
        "sine",
        "-t",
        "2",
        "-metadata:s:a:0",
        "language=ger",
        "-c:v",
        "mpeg4",
        "-c:a",
        "ac3",
        path,
      ]);
      expect(made.exitCode).toBe(0);
      const info = await ffprobe(path);
      expect(info).toMatchObject({
        hasVideo: true,
        width: 1920,
        height: 800,
        videoCodec: "mpeg4",
      });
      expect(info.audio).toMatchObject([{ codec: "ac3", language: "deu" }]);
      expect(info.durationMs).toBeGreaterThan(1500);
      await Bun.write(path, "not a video");
      await expect(ffprobe(path)).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
