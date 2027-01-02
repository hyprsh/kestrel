/** Links to albums, in the search and by themselves. */
import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  type AlbumLink,
  albumLink,
} from "../../src/api/contract/album-link.ts";
import type { NamedAlbum, YtDlp } from "../../src/youtube/ytdlp.ts";
import { startApp, tempDir } from "../support.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const spotify = "4m2880jivSbbyEGAKfITCa";
const list = "OLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

test("a link is reduced to its id, and its address built anew", () => {
  const at = (address: string): AlbumLink => ({
    kind: "service",
    addresses: [address],
    name: "",
  });
  const links: [string, AlbumLink][] = [
    [
      `https://open.spotify.com/intl-de/album/${spotify}?si=x#y`,
      at(`https://open.spotify.com/album/${spotify}`),
    ],
    [
      `open.spotify.com/album/${spotify}`,
      at(`https://open.spotify.com/album/${spotify}`),
    ],
    [
      "https://www.deezer.com/de/album/123?utm=x",
      at("https://www.deezer.com/album/123"),
    ],
    ["http://deezer.com/album/123", at("https://www.deezer.com/album/123")],
    [
      `https://musicbrainz.org/release/${id(1)}`,
      { kind: "musicbrainz", entity: "release", mbid: id(1) },
    ],
    [
      `https://musicbrainz.org/release-group/${id(1)}/details`,
      { kind: "musicbrainz", entity: "release-group", mbid: id(1) },
    ],
    [
      `https://music.youtube.com/playlist?list=${list}&si=x`,
      { kind: "youtube", id: list },
    ],
    [
      "https://music.youtube.com/browse/MPREb_abcdefghijk",
      { kind: "youtube", id: "MPREb_abcdefghijk" },
    ],
  ];
  for (const [text, link] of links)
    expect([text, albumLink(text)]).toEqual([text, link]);

  const apple = albumLink(
    "https://music.apple.com/ch/album/paper-boats-deluxe/123?l=de",
  );
  if (!apple || apple === "other" || apple.kind !== "service")
    throw new Error("no link");
  expect(apple.name).toBe("paper boats deluxe");
  expect(apple.addresses.slice(0, 2)).toEqual([
    "https://music.apple.com/ch/album/123",
    "https://music.apple.com/us/album/123",
  ]);
  expect(new Set(apple.addresses).size).toBe(apple.addresses.length);
});

test("other links to these services are no albums, and other texts no links", () => {
  for (const text of [
    `https://open.spotify.com/track/${spotify}`,
    "https://open.spotify.com/album/short",
    `https://open.spotify.com/album/${spotify}%2F..`,
    "https://open.spotify.com/",
    "https://music.apple.com/ch/album/paper-boats/123?i=456",
    "https://music.apple.com/ch/artist/the-examples/123",
    "https://www.deezer.com/playlist/123",
    "https://music.youtube.com/watch?v=aaaaaaaaaa1",
    "https://music.youtube.com/playlist?list=PLabcdefghijklmnop",
    `https://musicbrainz.org/artist/${id(1)}`,
    "https://musicbrainz.org/release/../../etc",
    "https://spotify.link/abc",
    "https://spoti.fi/abc",
    "https://dzr.page.link/abc",
  ])
    expect([text, albumLink(text)]).toEqual([text, "other"]);
  for (const text of [
    "",
    "paper boats",
    "constructor",
    "https://example.com/album/1",
    `https://open.spotify.com.example.com/album/${spotify}`,
    `https://example.com/?u=https://open.spotify.com/album/${spotify}`,
    `https://www.youtube.com/playlist?list=${list}`,
    "https://open.spotify.com/%",
  ])
    expect([text, albumLink(text)]).toEqual([text, null]);
});

const group = (n: number, title: string, type = "Album") => ({
  id: id(n),
  title,
  "primary-type": type,
  "first-release-date": "2004",
  "artist-credit": [{ name: "The Examples", artist: { name: "The Examples" } }],
});

let running: ReturnType<typeof startApp> | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
});

/** `known` are the addresses MusicBrainz has, each with the release it belongs to. */
async function start({
  known = {},
  album = () => Promise.reject(new Error("refused")),
  music: on = true,
}: {
  known?: Record<string, string>;
  album?: (id: string) => Promise<NamedAlbum>;
  music?: boolean;
} = {}) {
  const asked: string[] = [];
  const dir = tempDir();
  running = startApp({
    dir,
    ytdlp: {
      album: (id: string) => {
        asked.push(`youtube ${id}`);
        return album(id);
      },
    } as YtDlp,
    music: {
      gapMs: 1,
      patienceMs: 2000,
      fetch: async (address) => {
        const url = new URL(address);
        expect(url.hostname).toBe("musicbrainz.org");
        const path = url.pathname.replace("/ws/2/", "");
        const q = url.searchParams;
        if (path === "url") {
          const all = q.getAll("resource");
          asked.push(`addresses ${all.length}`);
          const urls = all.flatMap((resource) =>
            known[resource]
              ? [
                  {
                    resource,
                    relations: [{ release: { id: known[resource] } }],
                  },
                ]
              : [],
          );
          if (all.length > 1) return Response.json({ urls });
          return Response.json(urls[0] ?? { error: "Not Found" }, {
            status: urls[0] ? 200 : 404,
          });
        }
        const release = q.get("release");
        if (release) {
          asked.push("release");
          if (release === id(8))
            return Response.json({
              "release-groups": [group(7, "Fold", "Single")],
            });
          return release === id(9)
            ? Response.json({ "release-groups": [group(1, "Paper Boats")] })
            : Response.json({ error: "Not Found" }, { status: 404 });
        }
        asked.push(`words ${q.get("query")}`);
        return Response.json({ "release-groups": [group(2, "Tin Cars")] });
      },
    },
  });
  const call = await running.admin();
  const music = join(dir, "media/music");
  mkdirSync(music, { recursive: true });
  if (on) await call("PATCH", "/settings/root-folders", { music: [music] });
  const search = async (q: string) => {
    const { status, body } = await call(
      "GET",
      `/music/search?${new URLSearchParams({ q })}`,
    );
    return {
      status,
      link: body.link,
      titles: body.albums?.map((a: { title: string }) => a.title),
    };
  };
  return { search, asked };
}

test("the album of a link MusicBrainz knows is found, and no service is asked", async () => {
  const { search, asked } = await start({
    known: {
      [`https://open.spotify.com/album/${spotify}`]: id(9),
      "https://music.apple.com/fr/album/123": id(9),
      [`https://www.youtube.com/playlist?list=${list}`]: id(9),
    },
  });
  for (const link of [
    `https://open.spotify.com/album/${spotify}?${"x".repeat(300)}`,
    "https://music.apple.com/ch/album/paper-boats/123",
    `https://music.youtube.com/playlist?list=${list}`,
    `https://musicbrainz.org/release/${id(9)}`,
  ])
    expect([link, await search(link)]).toEqual([
      link,
      { status: 200, link: "known", titles: ["Paper Boats"] },
    ]);
  expect(asked.filter((a) => /youtube|words/.test(a))).toEqual([]);
});

test("for an unknown link the album is searched for by the name the link or YouTube gives", async () => {
  const { search, asked } = await start({
    album: async () => ({
      list,
      title: "Tin Cars (Deluxe)",
      artist: "The Examples",
    }),
  });
  const named = { status: 200, link: "named", titles: ["Tin Cars"] };
  expect(await search("https://music.apple.com/ch/album/tin-cars/123")).toEqual(
    named,
  );
  expect(asked.at(-1)).toContain('releasegroup:"cars"');
  asked.length = 0;
  for (const id of [`playlist?list=${list}`, "browse/MPREb_abcdefghijk"])
    expect(await search(`https://music.youtube.com/${id}`)).toEqual(named);
  expect(asked.filter((a) => a.startsWith("youtube"))).toEqual([
    `youtube ${list}`,
    "youtube MPREb_abcdefghijk",
  ]);
  expect(asked.at(-1)).toContain('artist:"Examples"');
  expect(asked.at(-1)).not.toContain("Deluxe");
});

test("a link that leads nowhere finds nothing, a single is no album", async () => {
  const { search, asked } = await start({
    known: { "https://www.deezer.com/album/8": id(8) },
  });
  const none = { status: 200, link: "none", titles: [] };
  for (const link of [
    `https://open.spotify.com/album/${spotify}`,
    "https://www.deezer.com/album/8",
    `https://musicbrainz.org/release/${id(5)}`,
    `https://music.youtube.com/playlist?list=${list}`,
    "https://music.youtube.com/browse/MPREb_abcdefghijk",
  ])
    expect([link, await search(link)]).toEqual([link, none]);
  expect(asked.filter((a) => a.startsWith("words"))).toEqual([]);
});

test("a link to a song is refused, and with Music off every link", async () => {
  const { search, asked } = await start();
  expect(
    (await search(`https://open.spotify.com/track/${spotify}`)).status,
  ).toBe(422);
  expect((await search("tin cars")).link).toBeNull();
  await running!.stop();
  asked.length = 0;
  const off = await start({ music: false });
  expect(
    (await off.search(`https://open.spotify.com/album/${spotify}`)).status,
  ).toBe(409);
  expect(off.asked).toEqual([]);
});
