import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  audioIn,
  folderOf,
  newFolder,
  trackName,
} from "../../src/music/folders.ts";
import type { Track } from "../../src/music/musicbrainz.ts";
import {
  matchMixed,
  matchTracks,
  type TrackFile,
} from "../../src/music/tracks.ts";
import { parseAudio } from "../../src/probe/probe.ts";
import { tempDir } from "../fakes.ts";

const minute = 60_000;
/** Tracks of these lengths in minutes; null for one MusicBrainz does not know. */
const disc = (number: number, lengths: (number | null)[]): Track[] =>
  lengths.map((m, i) => ({
    disc: number,
    number: i + 1,
    title: `Song ${"abcdefghijklmnop"[i]}${number}`,
    artist: "X",
    lengthMs: m === null ? null : m * minute,
  }));
const file = (
  path: string,
  minutes: number,
  more: Partial<TrackFile> = {},
) => ({
  path: `/d/${path}`,
  lengthMs: minutes * minute,
  disc: null,
  number: null,
  title: "",
  ...more,
});
const order = (files: TrackFile[], tracks: Track[]) =>
  matchTracks(files, tracks)?.map((f) => f.path.slice(3)) ?? null;

const mixedOrder = (files: TrackFile[], tracks: Track[]) =>
  matchMixed(files, tracks)?.map((f) => f.path.slice(3)) ?? null;

test("files find their tracks by tags, by name, by title or by their order", () => {
  const one = disc(1, [3, 4, 5]);
  expect(
    order(
      [
        file("x.flac", 5, { number: 3 }),
        file("y.flac", 3, { number: 1 }),
        file("z.flac", 4.1, { number: 2 }),
      ],
      one,
    ),
  ).toEqual(["y.flac", "z.flac", "x.flac"]);
  expect(
    order([file("02-b.mp3", 4), file("03.mp3", 5), file("01 a.mp3", 3)], one),
  ).toEqual(["01 a.mp3", "02-b.mp3", "03.mp3"]);
  expect(
    order(
      [
        file("q.mp3", 5, { title: "Song C1" }),
        file("r.mp3", 3, { title: "song a1" }),
        file("s.mp3", 4, { title: "Song: B1" }),
      ],
      one,
    ),
  ).toEqual(["r.mp3", "s.mp3", "q.mp3"]);
  // Records count A1, A2, B1.
  expect(
    order([file("B1.flac", 5), file("A1.flac", 3), file("A2.flac", 4)], one),
  ).toEqual(["A1.flac", "A2.flac", "B1.flac"]);
});

test("several discs are told apart by tag, name, folder or a count that runs on", () => {
  const two = [...disc(1, [3, 4]), ...disc(2, [5, 6])];
  const at = (names: string[]) =>
    order(
      [
        file(names[3]!, 6),
        file(names[2]!, 5),
        file(names[1]!, 4),
        file(names[0]!, 3),
      ],
      two,
    );
  for (const names of [
    ["101 a.flac", "102 b.flac", "201 c.flac", "202 d.flac"],
    ["1-01 a.flac", "1-02 b.flac", "2-01 c.flac", "2-02 d.flac"],
    ["CD1/01 a.flac", "CD1/02 b.flac", "CD2/01 c.flac", "CD2/02 d.flac"],
    ["01 a.flac", "02 b.flac", "03 c.flac", "04 d.flac"],
  ])
    expect(at(names)).toEqual(names);
  expect(
    order(
      [
        file("a", 5, { disc: 2, number: 1 }),
        file("b", 6, { disc: 2, number: 2 }),
        file("c", 3, { disc: 1, number: 1 }),
        file("d", 4, { disc: 1, number: 2 }),
      ],
      two,
    ),
  ).toEqual(["c", "d", "a", "b"]);
});

test("another album, another recording or half an album is not taken", () => {
  const one = disc(1, [3, 4, 5]);
  const numbered = (...minutes: number[]) =>
    minutes.map((m, i) => file(`0${i + 1}.flac`, m, { number: i + 1 }));
  expect(matchTracks(numbered(3, 4), one)).toBeNull();
  expect(matchTracks(numbered(3, 4, 5, 2), one)).toBeNull();
  expect(matchTracks(numbered(6, 7, 2), one)).toBeNull();
  // One track of another length is taken only if its name is right: a hidden song after the last one.
  expect(matchTracks(numbered(3, 4, 9), one)).toBeNull();
  const hidden = numbered(3, 4, 9);
  hidden[2]!.title = "Song c1";
  expect(matchTracks(hidden, one)).not.toBeNull();
  // The same titles at other lengths are a live album.
  const live = numbered(5, 6, 9).map((f, i) => ({
    ...f,
    title: one[i]!.title,
  }));
  expect(matchTracks(live, one)).toBeNull();
  // Where MusicBrainz knows no length, numbers alone prove nothing.
  const unknown = disc(1, [null, null, null]);
  expect(matchTracks(numbered(3, 4, 5), unknown)).toBeNull();
  expect(
    matchTracks(
      numbered(3, 4, 5).map((f, i) => ({ ...f, title: unknown[i]!.title })),
      unknown,
    ),
  ).not.toBeNull();
});

test("titles that say another order or another album are believed", () => {
  const near = (titles: string[]): Track[] =>
    titles.map((title, i) => ({
      disc: 1,
      number: i + 1,
      title,
      artist: "X",
      lengthMs: 200_000 + i * 5_000,
    }));
  const held = near(["Fold", "Float", "Sink"]);
  const given = (names: string[], off = 5_000) =>
    names.map((name, i) => ({
      ...file(`${name}.flac`, 0),
      lengthMs: 200_000 + i * 5_000 + off,
    }));
  // Another edition's order: each title still goes to its own track.
  const other = given(["01 Float", "02 Fold", "03 Sink"]);
  expect(order(other, held)).toEqual([
    "02 Fold.flac",
    "01 Float.flac",
    "03 Sink.flac",
  ]);
  expect(order(other, near(["Float", "Fold", "Sink"]))).toHaveLength(3);
  // The same with something behind each title.
  const four = near(["Fold", "Float", "Sink", "Drift"]);
  for (const more of [" (Remastered)", " (2011 Remaster)", " (feat. Y)"]) {
    const names = ["Fold", "Sink", "Float", "Drift"].map((t) => t + more);
    const files = given(names.map((t, i) => `0${i + 1} ${t}`));
    expect(matchTracks(files, four)).toBeNull();
    expect(
      matchTracks(
        given(["a", "b", "c", "d"]).map((f, i) => ({
          ...f,
          number: i + 1,
          title: names[i]!,
        })),
        four,
      ),
    ).toBeNull();
  }
  // Another album of like lengths.
  expect(
    matchTracks(given(["01 Alpha", "02 Beta", "03 Gamma"]), held),
  ).toBeNull();
  // A translation: nothing but the lengths, and those are the same.
  expect(
    matchTracks(given(["01 Alpha", "02 Beta", "03 Gamma"], 500), held),
  ).not.toBeNull();
  // Names without numbers.
  expect(order(given(["Fold", "Float", "Sink"]), held)).toEqual([
    "Fold.flac",
    "Float.flac",
    "Sink.flac",
  ]);
});

describe("discs thrown together, with each number there twice", () => {
  const two = [...disc(1, [3, 4, 5, 3.5]), ...disc(2, [3.5, 3, 4])];
  /** As one release group names them: the title of the last disc on every file of a number. */
  const thrown = (minutes: number[] = [3, 4, 5, 3.5, 3.5, 3, 4]) =>
    minutes.map((m, i) => {
      const { number, title } = two[i]!;
      const last = two.findLast((t) => t.number === number)!;
      return file(`0${number}-x-${title.at(-2)}${i}.flac`, m + 0.03, {
        number,
        title: last.title,
      });
    });
  const right = thrown().map((f) => f.path.slice(3));

  test("the lengths tell them apart, by the tags' numbers or the names'", () => {
    expect(mixedOrder(thrown().reverse(), two)).toEqual(right);
    const untagged = thrown().map((f) => ({ ...f, number: null, title: "" }));
    expect(mixedOrder(untagged.reverse(), two)).toEqual(right);
    // A tag that gives every file the same disc says nothing.
    const one = thrown().map((f) => ({ ...f, disc: 1 }));
    expect(mixedOrder(one.reverse(), two)).toEqual(right);
  });

  test("only when two tracks of a number differ enough in length", () => {
    // The second disc's first track is this much longer than the first disc's.
    const apart = (seconds: number) => {
      const tracks = two.map((t, i) =>
        i === 4 ? { ...t, lengthMs: two[0]!.lengthMs! + seconds * 1000 } : t,
      );
      const files = thrown([3, 4, 5, 3.5, 3 + seconds / 60, 3, 4]);
      return mixedOrder(files.reverse(), tracks);
    };
    expect(apart(9)).toEqual(right);
    for (const seconds of [0, 1, 3, 6]) expect(apart(seconds)).toBeNull();
  });

  test("not when one is missing, double, too long or of unknown length", () => {
    expect(matchMixed(thrown().slice(1), two)).toBeNull();
    const files = thrown();
    expect(
      matchMixed([...files.slice(1), { ...files[1]! }].reverse(), two),
    ).toBeNull();
    expect(matchMixed(thrown([3, 4, 5.1, 3.5, 3.5, 3, 4]), two)).toBeNull();
    const unknown = two.map((t, i) => (i === 2 ? { ...t, lengthMs: null } : t));
    expect(matchMixed(thrown().reverse(), unknown)).toBeNull();
  });

  test("not when they are another edition with as many tracks", () => {
    // The same songs, divided otherwise.
    const other = [...disc(1, [3, 4, 5]), ...disc(2, [3.5, 3.5, 3, 4])];
    expect(matchMixed(thrown().reverse(), other)).toBeNull();
    // Two songs of like length in another order: the titles say so.
    const swapped = two.map((t, i) =>
      i === 2
        ? { ...t, title: two[3]!.title, lengthMs: 5 * minute }
        : i === 3
          ? { ...t, title: two[2]!.title }
          : t,
    );
    expect(matchMixed(thrown().reverse(), swapped)).toBeNull();
    // Each file of a number has the title the other should have.
    const crossed = thrown().map((f, i) =>
      i === 0 || i === 4 ? { ...f, title: two[4 - i]!.title } : f,
    );
    expect(matchMixed(crossed.reverse(), two)).toBeNull();
  });

  test("not when folders, tags or names say other discs", () => {
    const wrong = (i: number) => (i < 4 ? 2 : 1);
    for (const say of [
      (f: TrackFile, i: number) => ({
        ...f,
        path: f.path.replace("/d/", `/d/CD${wrong(i)}/`),
      }),
      (f: TrackFile, i: number) => ({ ...f, disc: wrong(i) }),
      (f: TrackFile, i: number) => ({
        ...f,
        path: f.path.replace("/d/", `/d/CD${wrong(i)}-`),
      }),
      (f: TrackFile, i: number) => ({
        ...f,
        path: f.path.replace("/d/", `/d/Disc_${wrong(i)}-`),
      }),
      (f: TrackFile, i: number) => ({
        ...f,
        path: f.path.replace("/d/", `/d/CD_${wrong(i)}/`),
      }),
      (f: TrackFile, i: number) => ({
        ...f,
        path: f.path.replace("/d/", `/d/${wrong(i)}-`),
      }),
    ])
      expect(matchMixed(thrown().map(say).reverse(), two)).toBeNull();
    // Here the names only look as if they did.
    const digits = thrown().map((f) => ({
      ...f,
      path: f.path.replace("-x-", "-10 apples-"),
    }));
    expect(matchMixed(digits.reverse(), two)).toHaveLength(7);
  });

  test("an exact title counts before one that is nearly the same", () => {
    const tracks = [...disc(1, [3]), ...disc(2, [3.5])].map((t, i) => ({
      ...t,
      title: ["Blue (Studio)", "Blue (Live)"][i]!,
    }));
    const files = (titles: string[]) =>
      titles.map((title, i) =>
        file(`01-${title}.flac`, [3, 3.5][i]!, { number: 1, title }),
      );
    expect(matchMixed(files(["Blue (Live)", "Blue (Studio)"]), tracks)).toBe(
      null,
    );
    expect(
      matchMixed(files(["Blue (Live)", "Blue (Live)"]).reverse(), tracks),
    ).toHaveLength(2);
  });

  test("a bare title on both files of a number can mean the remix, though another number has just that title", () => {
    const tracks = [...disc(1, [3, 4]), ...disc(2, [3.5])].map((t, i) => ({
      ...t,
      title: ["Alpha", "Blue", "Blue (Remix)"][i]!,
    }));
    const files = (titles: string[]) =>
      [3, 4, 3.5]
        .map((m, i) =>
          file(`${i}.flac`, m, { number: [1, 2, 1][i]!, title: titles[i]! }),
        )
        .reverse();
    const all = ["0.flac", "1.flac", "2.flac"];
    expect(mixedOrder(files(["Blue", "Blue", "Blue"]), tracks)).toEqual(all);
    // Another version, which is no track here, or a title only one of them has.
    const live = tracks.map((t, i) =>
      i === 1 ? { ...t, title: "Blue (Live)" } : t,
    );
    expect(
      matchMixed(files(["Blue (Live)", "Blue (Live)", "Blue (Live)"]), live),
    ).toBeNull();
    expect(
      matchMixed(files(["Blue", "Blue", "Blue (Remix)"]), tracks),
    ).toBeNull();
    // A number that is there once: the same song twice, and the remix missing.
    const once = [...disc(1, [3, 3.5, 3.53]), ...disc(2, [4])].map((t, i) => ({
      ...t,
      title: ["Alpha", "Blue", "Blue (Remix)", "Delta"][i]!,
    }));
    const double = [3, 3.5, 3.5, 4].map((m, i) =>
      file(`${i}.flac`, m, {
        number: [1, 2, 3, 1][i]!,
        title: ["Delta", "Blue", "Blue", "Delta"][i]!,
      }),
    );
    expect(matchMixed(double, once)).toBeNull();
  });

  test("a title that is there once more on another number is no obstacle", () => {
    const tracks = [...disc(1, [3, 4]), ...disc(2, [3.5])].map((t, i) => ({
      ...t,
      title: ["Alpha", "Intro", "Intro"][i]!,
    }));
    const files = [3, 4, 3.5].map((m, i) =>
      file(`${i}.flac`, m, { number: [1, 2, 1][i]!, title: "Intro" }),
    );
    expect(mixedOrder(files.toReversed(), tracks)).toEqual([
      "0.flac",
      "1.flac",
      "2.flac",
    ]);
  });
});

test("names are made from outside text without leaving their folder", () => {
  const all = [{ disc: 1, number: 1 }];
  const name = (title: string) =>
    trackName({ disc: 1, number: 1, title }, all, ".flac");
  expect(name("Fold")).toBe("01 - Fold.flac");
  expect(name("AC/DC: Live?")).toBe("01 - ACDC - Live.flac");
  expect(name("../../etc/passwd")).toBe("01 - etcpasswd.flac");
  expect(name("???")).toBe("01 - _.flac");
  expect(name("a\nb\0c")).toBe("01 - a b c.flac");
  expect(Buffer.byteLength(name("ü".repeat(400)))).toBeLessThanOrEqual(255);
  expect(
    trackName(
      { disc: 2, number: 3, title: "Sink" },
      [...all, { disc: 2, number: 3 }],
      ".mp3",
    ),
  ).toBe("203 - Sink.mp3");
  const folder = (artist: string, title: string) =>
    newFolder("/nowhere", { artist, title, year: 2004 }, () => false);
  expect(folder("..", ".")).toBe("/nowhere/_/_");
  expect(folder("The Examples", "...Boats.")).toBe(
    "/nowhere/The Examples/Boats",
  );
  expect(
    newFolder("/nowhere", { artist: "X", title: "X", year: 2004 }, (p) =>
      p.endsWith("X/X"),
    ),
  ).toBe("/nowhere/X/X (2004)");
});

test("an album's folder is found however it is spelled", () => {
  const root = tempDir();
  const make = (path: string) =>
    mkdirSync(join(root, path), { recursive: true });
  const find = (artist: string, title: string, others: string[] = []) =>
    folderOf(
      [root],
      { artist, title, year: 2004 },
      new Set(others.map((o) => join(root, o))),
    )?.slice(root.length + 1) ?? null;
  for (const path of [
    "the examples/PAPER BOATS (2004) [FLAC]",
    "The Examples/2007 - Tin Cars",
    "The Examples/The Examples - Früh",
    "The Examples/Glass (Live)",
    "Ann Example - Solo (2001)",
    "1989/1989",
  ])
    make(path);
  // On a disk that ignores case the first two artists are one folder.
  expect(find("The Examples", "Paper Boats")?.toLowerCase()).toBe(
    "the examples/paper boats (2004) [flac]",
  );
  expect(find("The Examples", "Tin Cars")).toContain("2007 - Tin Cars");
  expect(find("Examples", "Frueh")).toContain("The Examples - Früh");
  expect(find("Ann Example", "Solo")).toBe("Ann Example - Solo (2001)");
  expect(find("1989", "1989")).toBe("1989/1989");
  // A live album is another one.
  expect(find("The Examples", "Glass")).toBeNull();
  expect(find("The Examples", "Solo")).toBeNull();
  // That is where another Album of Kestrel's is.
  expect(find("1989", "1989", ["1989/1989"])).toBeNull();
});

test("what people add to a folder's name does not hide the album", () => {
  const find = (artist: string, title: string, year: number, path: string) => {
    const root = tempDir();
    mkdirSync(join(root, path), { recursive: true });
    return folderOf([root], { artist, title, year }, new Set()) !== null;
  };
  for (const name of [
    "Boats",
    "Boats [FLAC]",
    "Boats (Deluxe Edition)",
    "2004 - Boats [FLAC]",
    "Boats [16bit-44.1kHz]",
    "Boats (2004) [FLAC 24-96]",
    "Boats - Boats",
    "Boats 2011 Remaster",
  ])
    expect([name, find("Boats", "Boats", 2004, `Boats/${name}`)]).toEqual([
      name,
      true,
    ]);
  for (const name of [
    "1989",
    "1989 (Deluxe Edition)",
    "1989 [FLAC]",
    "1989 (2014)",
    "2014 - 1989",
  ])
    expect([name, find("X", "1989", 2014, `X/${name}`)]).toEqual([name, true]);
  // As Kestrel itself spells them.
  for (const title of ["AB/CD", "Face/Off", "B*A*T", "???", "ü".repeat(300)]) {
    const path = newFolder(
      "/",
      { artist: "A/B", title, year: 2004 },
      () => false,
    );
    expect([title, find("A/B", title, 2004, path)]).toEqual([title, true]);
  }
  for (const [title, name] of [
    ["Hits 2000", "Hits 1999"],
    ["Boats", "Boats (Live)"],
    ["Boats", "Boats (Volume 2)"],
    ["Boats", "Boats II"],
    ["The 2nd Mini Album", "The 1st Mini Album"],
    ["5th Symphony", "3rd Symphony"],
    ["New Moon", "Moon"],
    ["New Moon", "Full Moon"],
    ["Real Love", "Love"],
    ["Love", "Real Love"],
    ["Mix 3000", "Mix 4000"],
    ["Hits", "Hits 1999"],
  ])
    expect([name, find("X", title!, 2000, `X/${name}`)]).toEqual([name, false]);
  for (const [artist, title, path] of [
    ["Förk", "Debüt", "Fork/Debut"],
    ["Förk", "Debüt", "Foerk/1993 - Debuet [FLAC]"],
    ["AB/CD", "Tin Cars", "ABCD - Tin Cars (1980)"],
    ["X", "Tin Cars", "X/X - 1980 - Tin Cars"],
    ["X", "New Moon", "X/New Moon (Deluxe Edition)"],
  ])
    expect([path, find(artist!, title!, 1980, path!)]).toEqual([path, true]);
  // Another artist, whose name starts the same.
  expect(find("Boats", "Boats", 2004, "Boats UK")).toBe(false);
});

test("music is found in folders, and links in a download are not followed", () => {
  const dir = tempDir();
  const write = (path: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), "x");
  };
  for (const path of ["CD1/01.FLAC", "CD2/01.mp3", "cover.jpg", "x.nfo"])
    write(path);
  symlinkSync("/etc/hosts", join(dir, "02.flac"));
  expect(audioIn(dir)).toEqual({
    files: [join(dir, "CD1/01.FLAC"), join(dir, "CD2/01.mp3")],
    archives: false,
  });
  write("x.part1.rar");
  expect(audioIn(dir).archives).toBe(true);
});

test("ffprobe's answer for music gives its length, kind and tags", () => {
  const read = (stream: object, format: object) =>
    parseAudio(
      JSON.stringify({
        streams: [
          { codec_type: "video", codec_name: "mjpeg" },
          { codec_type: "audio", ...stream },
        ],
        format,
      }),
    );
  expect(
    read(
      { codec_name: "flac", bits_per_raw_sample: "16" },
      {
        duration: "181.02",
        bit_rate: "900000",
        tags: { TITLE: " Fold ", track: "3/12", disc: "1" },
      },
    ),
  ).toEqual({
    durationMs: 181_020,
    codec: "flac",
    bitrate: 900_000,
    bitDepth: 16,
    disc: 1,
    track: 3,
    title: "Fold",
  });
  expect(
    read(
      {
        codec_name: "opus",
        bit_rate: "130000",
        tags: { title: "Sink", TRACKNUMBER: "A1" },
      },
      { duration: "1" },
    ),
  ).toMatchObject({
    bitrate: 130_000,
    bitDepth: 0,
    track: null,
    title: "Sink",
  });
  expect(parseAudio('{"streams":[],"format":{}}')).toMatchObject({
    codec: "",
    durationMs: 0,
  });
});
