import { describe, expect, test } from "bun:test";
import { matchAlbum, searchTexts } from "../../src/music/match.ts";

const album = (artist: string, title: string, tracks = 12) => ({
  artist,
  title,
  type: "Album",
  tracks: Array.from({ length: tracks }, () => ({ lengthMs: 200_000 })),
});
const boats = album("Ann Example & The Samples", "Paper Boats");
const mp3 = 3010;
const flac = 3040;
/** "quality" or "quality: extra words", or null. */
function read(name: string, mb = 400, category = flac, wanted = boats) {
  const m = matchAlbum(wanted, {
    title: name,
    size: mb * 1e6,
    categories: [category],
  });
  return m && (m.extra ? `${m.quality}: ${m.extra}` : m.quality);
}

describe("names of the album", () => {
  for (const [name, expected] of [
    ["Ann_Example_And_The_Samples-Paper_Boats-CD-FLAC-2004-GRP", "flac"],
    ["Ann Example-Paper Boats-16BIT-44-KHZ-WEB-FLAC-2004-GRP", "flac"],
    ["Ann.Example.-.Paper.Boats.1997.24.96.FLAC.vinyl", "flac24"],
    ["Ann Example-Paper Boats-24-192-WEB-FLAC-REMASTERED-2012-GRP", "flac24"],
    ["Ann Example - 2004 - Paper Boats (2496 FLAC)", "flac24"],
    ["Ann Example - Ann Example - Paper Boats (2004)", "flac"],
    [
      "Ann Example &amp; The Samples-Paper Boats (Deluxe Edition)-FLAC-2004-GRP",
      "flac",
    ],
    [
      '[02/17] "Ann_Example-Paper_Boats-(258128)-READNFO-REISSUE-CD-FLAC-1990-GRP.part1.rar"',
      "flac",
    ],
    [
      '(www.example.org) <Sponsored by Someone> "Ann Example - Paper Boats-FLAC"',
      "flac",
    ],
    ["(Discography) Ann Example - 2004 - Paper Boats [LOSSLESS]", "flac"],
    ["Ann Example - Paper Boats (DTSWAVs)", "unknown"],
  ] as const)
    test(name, () => expect(read(name)).toBe(expected));

  for (const [name, expected] of [
    ["Ann Example-Paper Boats-2004-GRP INT", "unknown"],
    ["Ann Example-Paper Boats-WEB-2026-GRP", "unknown"],
    ["Ann Example - Paper Boats (2004) [MP3-V0]", "mp3"],
    ["Ann.Example.-.Paper.Boats.(320.kbps)", "mp3"],
    ["Ann Example - Paper Boats (2004) MP3 192 kbps", "low"],
    ["Ann Example-Paper Boats-WEB-AAC-320-2004-GRP", "unknown"],
    ["Ann Example - Paper Boats (M4A 320 kbps)", "unknown"],
    ["Ann Example - Paper Boats FLAC", "flac"],
  ] as const)
    test(`${name}, in MP3`, () => expect(read(name, 100, mp3)).toBe(expected));
});

describe("other albums", () => {
  for (const [name, expected] of [
    ["Ann Example-Paper Boats Live-FLAC-2004-GRP", "flac: live"],
    ["Ann Example-Paper Boats Remixed-FLAC-2004-GRP", "flac: remixed"],
    ["Ann Example-Paper Boats (Deluxe Edition) CD1 FLAC", "flac: cd1"],
    ["Ann Example-Paper Boats-WEB-FLAC-Disc-1-of-2", "flac: disc 1"],
    ["Ann Example-Paper Boats-CD-FLAC-CD2-2004-GRP", "flac: cd2"],
    ["Ann Example-Paper Boats-FLAC-2004-CD2", "flac: cd2"],
    ["Ann Example-Paper Boats-FLAC-2004-Disc 1 of 2", "flac: disc 1"],
    ["Ann Example-Paper Boats-2CD-FLAC-2004-GRP", "flac"],
    ["Ann Example-Paper Boats-CD-16-44-FLAC-2004-GRP", "flac"],
    ["Ann Example-Paper Boats 2-FLAC-2004-GRP", "flac: 2"],
    [
      "Nobody-Tribute to Ann Example Paper Boats-FLAC",
      "flac: nobody tribute to",
    ],
  ] as const)
    test(`${name} is listed with what is odd`, () =>
      expect(read(name)).toBe(expected));

  for (const name of [
    "Ann Example-Tin Cars-FLAC-2004-GRP",
    "Ann Example-More Paper Boats-FLAC-2004-GRP",
    "Joann Example-Paper Boats-FLAC-2004-GRP",
    "Karaoke Crew-Paper Boats (Made Famous by Ann Example)-FLAC-2004-GRP",
    "Ann Example-Paper Boats-CDM-FLAC-2004-GRP",
    "Ann Example - Discography FLAC",
    "Ann Example",
    "",
  ])
    test(`${name || "no name"} is left out`, () =>
      expect(read(name)).toBeNull());

  test("a single track or a piece of a post is left out by its size", () => {
    expect(read("Ann Example - Paper Boats.flac", 30)).toBeNull();
    expect(read("Ann Example - Paper Boats - 24-96 kHz", 82)).toBeNull();
    expect(read("Ann Example - Paper Boats.mp3", 11, mp3)).toBeNull();
    // An indexer that does not say how large it is.
    expect(read("Ann Example - Paper Boats.flac", 0)).toBe("flac");
  });
});

test("titles that are numbers, the artist's own name or spelled with accents", () => {
  const numbered = album("Example Kids", "1");
  const kids = (name: string) => read(name, 400, flac, numbered);
  expect(kids("Example Kids-1 (Deluxe Edition)-FLAC-2013-GRP")).toBe("flac");
  expect(kids("Example Kids-10 (Deluxe Edition)-FLAC-2013-GRP")).toBeNull();
  expect(
    kids("Example Kids-Songs 1 (Deluxe Edition)-FLAC-2013-GRP"),
  ).toBeNull();

  const own = album("Ann Example", "Ann");
  expect(read("Ann Example-Ann-FLAC-2001-GRP", 400, flac, own)).toBe("flac");
  expect(read("Ann Example-Tin Cars-FLAC-2001-GRP", 400, flac, own)).toBeNull();

  const accents = album("Zoé Müller", "Früh & Spät: Lieder");
  for (const name of [
    "Zoé Müller - Früh & Spät FLAC",
    "Zoe_Mueller-Frueh_Und_Spaet-FLAC-2001-GRP".replace("Und", "And"),
    "Zoe.Muller-Fruh.Spat-FLAC-2001-GRP",
  ])
    expect(read(name, 400, flac, accents)).toBe("flac");

  const many = album("Various Artists", "Summer Hits");
  for (const name of [
    "VA-Summer_Hits-2CD-FLAC-2001-GRP",
    "Various - Summer Hits FLAC",
  ])
    expect(read(name, 400, flac, many)).toBe("flac");

  const apostrophe = album("The Examples", "Don’t Sink");
  for (const name of [
    "Examples-Dont Sink-FLAC-2001-GRP",
    "The Examples - Don't Sink FLAC",
  ])
    expect(read(name, 400, flac, apostrophe)).toBe("flac");
});

test("what an indexer is asked", () => {
  expect(searchTexts(boats)).toEqual(["Ann Example Paper Boats"]);
  expect(searchTexts(album("AA/BB", "Back (Live) [2001]"))).toEqual([
    "AA BB Back",
    "AABB Back",
  ]);
  expect(searchTexts(album("The Examples", "Don’t Sink"))).toEqual([
    "The Examples Sink",
  ]);
  expect(searchTexts(album("Various Artists", "Summer: Hits"))).toEqual([
    "Summer",
  ]);
});

test("what makes another album of it is never passed over", () => {
  for (const [title, name, expected] of [
    ["Boats (Live)", "Ann-Boats-CD-FLAC-2004-GRP", null],
    ["Boats (Live)", "Ann-Boats_(Live)-CD-FLAC-2004-GRP", "flac"],
    ["Boats (Remixes)", "Ann-Boats-CD-FLAC-2004-GRP", null],
    ["Boats: Volume 2", "Ann-Boats-CD-FLAC-2004-GRP", null],
    ["Boats (Ann’s Version)", "Ann-Boats-CD-FLAC-2004-GRP", null],
    ["Boats: The Best of Ann", "Ann-Boats-CD-FLAC-2004-GRP", "flac"],
    ["Boats", "Ann-Boats_Vol2-WEB-FLAC-2004-GRP", "flac: vol2"],
    ["Boats", "Ann-Boats_Pt2-WEB-FLAC-2004-GRP", "flac: pt2"],
    ["Boats", "Ann-Boats_300-WEB-FLAC-2004-GRP", "flac: 300"],
    ["Boats", "Ann - Boats [FLAC] (Live)", "flac: live"],
    ["Boats", "Ann-Boats-WEB-LIVE-FLAC", "flac: live"],
    ["Boats", "Ann-Boats_EP-WEB-FLAC-2004-GRP", "flac: ep"],
  ] as const)
    expect([
      title,
      name,
      read(name, 400, flac, album("Ann", title)) as string | null,
    ]).toEqual([title, name, expected]);

  const live = album("Live", "Tin Cars");
  expect(read("Live-Tin_Cars_Live-CD-FLAC-2019-GRP", 400, flac, live)).toBe(
    "flac: live",
  );
  expect(read("Live-Tin_Cars-CD-FLAC-2019-GRP", 400, flac, live)).toBe("flac");
  const ep = { ...album("Ann", "Boats", 5), type: "EP" };
  expect(read("Ann-Boats_EP-WEB-FLAC-2004-GRP", 130, flac, ep)).toBe("flac");
});

test("names that are written in another order or with few letters", () => {
  for (const [artist, title, name, expected] of [
    ["Ann", "Paper Boats", "Ann-2004-Paper Boats (FLAC)", "flac"],
    ["The The", "Boats", "The_The-Boats-CD-FLAC-2004-GRP", "flac"],
    ["!!!", "Boats", "!!!-Boats-CD-FLAC-2004-GRP", "flac"],
    ["Ann", "÷", "Ann-Divide-CD-FLAC-2004-GRP", "flac: divide"],
    ["Ann", "B.O.A.T.S.", "Ann-BOATS-CD-FLAC-2004-GRP", "flac"],
    ["Łona", "Żółw", "Lona-Zolw-CD-FLAC-2004-GRP", "flac"],
    ["Ann", "Boats", "Ann - Boats (24bit 192kHz)", "flac24"],
  ] as const)
    expect([name, read(name, 600, flac, album(artist, title))]).toEqual([
      name,
      expected,
    ]);
  // Spoken word in 64 kbit/s.
  expect(read("Ann Example - Paper Boats", 19, mp3)).toBe("unknown");
  expect(searchTexts(album("Ann", "B.O.A.T.S"))).toEqual([
    "Ann B O A T S",
    "Ann BOATS",
  ]);
  expect(searchTexts(album("Zoë", "Łódź"))).toEqual(["Zoë Łódź", "Zoe Lodz"]);
});

test("an artist with a slash, joined or apart", () => {
  const slash = album("AA/BB", "Back");
  for (const name of ["AA-BB-Back-FLAC-2001-GRP", "AABB - Back FLAC"])
    expect(read(name, 400, flac, slash)).toBe("flac");
});

test("a hostile name is read in no time, and a very long one not at all", () => {
  expect(read(`Ann Example-Paper Boats-FLAC-${"a".repeat(600)}`)).toBeNull();
  const start = performance.now();
  for (const piece of [
    "(",
    "[",
    "<",
    "&",
    "-2001",
    "1/1(",
    "ann ",
    "24-",
    "(.com",
  ])
    read(piece.repeat(600).slice(0, 512));
  expect(performance.now() - start).toBeLessThan(200);
});
