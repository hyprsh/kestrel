import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { episodeStem, safeName, withMissing } from "../../src/youtube/files.ts";
import { parseLink } from "../../src/youtube/links.ts";
import { createYtDlp, type YtDlp, ytDlpCopy } from "../../src/youtube/ytdlp.ts";
import { startApp, tempDir } from "../support.ts";

const ids = {
  one: "aaaaaaaaaa1",
  two: "aaaaaaaaaa2",
  three: "aaaaaaaaaa3",
  bad: "bbbbbbbbbbb",
};
const titles: Record<string, string> = {
  [ids.one]: "First: a day out",
  [ids.two]: "Second song",
  [ids.three]: "Third <story> & more",
  [ids.bad]: "Members only",
};
const channelId = "UC0000000000000000000000";
const listing = (videos: string[], title = "") => ({
  channelId,
  channelName: "Test Kids",
  title,
  videos: videos.map((id) => ({ id, title: titles[id]! })),
});

/** YouTube as it answers here: a channel lists its newest first. */
function fake(channel = [ids.two, ids.one]): YtDlp {
  return {
    about: async () => ({
      description: "Songs & stories",
      poster: "https://yt3.googleusercontent.com/avatar=s0",
      backdrop: "https://yt3.googleusercontent.com/banner=s0",
    }),
    async details(id, dir) {
      writeFileSync(join(dir, "video.jpg"), "thumb");
      return {
        title: titles[id]!,
        description: "About it",
        aired: "2026-03-04",
        thumbnail: join(dir, "video.jpg"),
      };
    },
    video: async (id) => listing([id]),
    playlist: async () => listing([ids.three, ids.one], "Stories"),
    channel: async () => listing(channel),
    playlistsOf: async () => [{ id: "PLstories", title: "Stories" }],
    channels: async () => [{ id: channelId, name: "Test Kids" }],
    async download(id, dir) {
      if (id === ids.bad) throw new Error("Join this channel to get access");
      writeFileSync(join(dir, "video.mp4"), "video");
      writeFileSync(join(dir, "video.jpg"), "jpeg");
      return {
        channelId,
        channelName: "Test Kids",
        title: titles[id]!,
        description: "About it",
        aired: "2026-03-04",
        video: join(dir, "video.mp4"),
        thumbnail: join(dir, "video.jpg"),
      };
    },
  };
}

test("only YouTube links are taken, and only their ids are kept", () => {
  expect(parseLink("https://youtu.be/aaaaaaaaaa1?t=3")).toEqual({
    kind: "video",
    id: ids.one,
    list: "",
  });
  expect(parseLink("youtube.com/watch?v=aaaaaaaaaa1&list=PLx&index=2")).toEqual(
    { kind: "video", id: ids.one, list: "PLx" },
  );
  // A mix is made up by YouTube as it goes.
  expect(
    parseLink("https://www.youtube.com/watch?v=aaaaaaaaaa1&list=RDaaa"),
  ).toEqual({ kind: "video", id: ids.one, list: "" });
  expect(parseLink("https://www.youtube.com/playlist?list=PLx")).toEqual({
    kind: "playlist",
    id: "PLx",
  });
  expect(parseLink("https://m.youtube.com/@KiKA/videos")).toEqual({
    kind: "channel",
    path: "@KiKA",
  });
  for (const no of [
    "https://example.com/watch?v=aaaaaaaaaa1",
    "https://youtube.com.example.com/@a",
    "https://www.youtube.com/watch?v=--exec",
    "--exec rm",
    "file:///etc/passwd",
    "",
  ])
    expect(parseLink(no)).toBeNull();
});

test("a title from a stranger makes a safe name within 255 bytes", () => {
  expect(safeName("../..\u202e/etc: x", 80)).toBe("etc - x");
  const stem = episodeStem("Ä".repeat(200), 2, 3, "ü".repeat(500), ids.one);
  expect(Buffer.byteLength(`${stem}-thumb.jpg`)).toBeLessThanOrEqual(255);
  expect(stem.endsWith(`[${ids.one}]`)).toBe(true);
});

describe("downloads", () => {
  let server: ReturnType<typeof startApp>;
  let call: Awaited<ReturnType<ReturnType<typeof startApp>["admin"]>>;
  let shows: string;

  async function start(ytdlp: YtDlp) {
    const dir = tempDir();
    shows = join(dir, "media", "tv");
    mkdirSync(shows, { recursive: true });
    server = startApp({
      dir,
      ytdlp,
      pictureFetch: (async (url: string) =>
        new Response(
          new Uint8Array([0xff, 0xd8, ...Buffer.from(url.slice(-9))]),
        )) as typeof fetch,
    });
    call = await server.admin();
  }
  const pass = () => server.app.jobs.pass("youtube");
  async function fetchLink(url: string) {
    const made = await call("POST", "/youtube/downloads", { url });
    expect(made.status).toBe(201);
    await pass();
    const { body } = await call("GET", "/youtube/downloads");
    return body.downloads.find((d: { id: number }) => d.id === made.body.id);
  }
  const channels = async () =>
    (await call("GET", "/youtube/channels")).body.channels;

  beforeEach(() => start(fake()));
  afterEach(() => server.stop());

  test("a channel is a show, numbered oldest first", async () => {
    expect(await fetchLink("https://www.youtube.com/@TestKids")).toMatchObject({
      status: "done",
      total: 2,
      done: 2,
      error: "",
    });
    const season = join(shows, "Test Kids (YouTube)", "Season 01");
    expect(readdirSync(season).sort()).toEqual([
      "Test Kids (YouTube) - S01E01 - First - a day out [aaaaaaaaaa1]-thumb.jpg",
      "Test Kids (YouTube) - S01E01 - First - a day out [aaaaaaaaaa1].mp4",
      "Test Kids (YouTube) - S01E01 - First - a day out [aaaaaaaaaa1].nfo",
      "Test Kids (YouTube) - S01E02 - Second song [aaaaaaaaaa2]-thumb.jpg",
      "Test Kids (YouTube) - S01E02 - Second song [aaaaaaaaaa2].mp4",
      "Test Kids (YouTube) - S01E02 - Second song [aaaaaaaaaa2].nfo",
      "season.nfo",
    ]);
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "tvshow.nfo"), "utf8"),
    ).toContain("<title>Test Kids (YouTube)</title>");
    // No working folder is left behind.
    expect(readdirSync(shows)).toEqual(["Test Kids (YouTube)"]);
    expect(await channels()).toMatchObject([{ title: "Test Kids", videos: 2 }]);
  });

  test("a playlist is a season, and a video is stored once", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    await fetchLink("https://www.youtube.com/playlist?list=PLstories");
    const [{ id }] = await channels();
    const { body } = await call("GET", `/youtube/channels/${id}`);
    expect(
      body.seasons.map((s: { number: number; title: string; videos: [] }) => [
        s.number,
        s.title,
        s.videos.length,
      ]),
    ).toEqual([
      [1, "Videos", 1],
      [2, "Stories", 1],
    ]);
    const nfo = readdirSync(
      join(shows, "Test Kids (YouTube)", "Season 02"),
    ).find((f) => f.includes("S02E01"));
    expect(nfo).toContain(ids.three);
  });

  test("one video that fails does not lose the others", async () => {
    await server.stop();
    await start(fake([ids.bad, ids.one]));
    const download = await fetchLink("https://www.youtube.com/@TestKids");
    expect(download).toMatchObject({ status: "failed", done: 1, total: 2 });
    expect(download.error).toContain("Join this channel");
    expect(await channels()).toMatchObject([{ videos: 1 }]);
  });

  test("a folder that is not the channel's is never written into", async () => {
    mkdirSync(join(shows, "Test Kids (YouTube)"));
    writeFileSync(join(shows, "Test Kids (YouTube)", "mine.mkv"), "x");
    await fetchLink(`https://youtu.be/${ids.one}`);
    expect(readdirSync(join(shows, "Test Kids (YouTube)"))).toEqual([
      "mine.mkv",
    ]);
    expect(await channels()).toMatchObject([
      { folder: `Test Kids [${channelId}] (YouTube)` },
    ]);
  });

  test("deleting a video keeps its number free, deleting a channel removes the folder", async () => {
    await fetchLink("https://www.youtube.com/@TestKids");
    const [{ id }] = await channels();
    const detail = await call("GET", `/youtube/channels/${id}`);
    const last = detail.body.seasons[0].videos[1];
    expect((await call("DELETE", `/youtube/videos/${last.id}`)).status).toBe(
      204,
    );
    const season = join(shows, "Test Kids (YouTube)", "Season 01");
    expect(readdirSync(season).filter((f) => f.includes("S01E02"))).toEqual([]);
    await fetchLink(`https://youtu.be/${ids.two}`);
    expect(readdirSync(season).some((f) => f.includes("S01E03"))).toBe(true);

    expect((await call("DELETE", `/youtube/channels/${id}`)).status).toBe(204);
    expect(existsSync(join(shows, "Test Kids (YouTube)"))).toBe(false);
    expect(existsSync(shows)).toBe(true);
    expect(await channels()).toEqual([]);
  });

  test("a link or Root folder that is not one is refused", async () => {
    for (const body of [
      { url: "https://example.com/x" },
      { url: `https://youtu.be/${ids.one}`, root_folder: "/etc" },
    ])
      expect((await call("POST", "/youtube/downloads", body)).status).toBe(422);
  });

  test("the matcher renames a folder's videos into the channel layout", async () => {
    const old = join(shows, "Kids old");
    mkdirSync(old);
    writeFileSync(join(old, "2024-01-01 Third story & more.mp4"), "3");
    writeFileSync(join(old, `whatever [${ids.two}].mkv`), "2");
    writeFileSync(join(old, `whatever [${ids.two}].de.srt`), "sub");
    writeFileSync(join(old, "home video.mp4"), "h");
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([
      { path: old, name: "Kids old", videos: 3 },
    ]);

    const matched = await call("POST", "/youtube/match", {
      path: old,
      url: "https://www.youtube.com/@TestKids",
    });
    expect(matched.status).toBe(200);
    expect(matched.body).toMatchObject({
      matched: 2,
      unmatched: 1,
      channel: { folder: "Test Kids (YouTube)", videos: 3 },
    });
    expect(
      readdirSync(join(shows, "Test Kids (YouTube)", "Season 02")),
    ).toContain(
      `Test Kids (YouTube) - S02E01 - Third story & more [${ids.three}].mp4`,
    );
    const loose = readdirSync(join(shows, "Test Kids (YouTube)", "Season 01"));
    expect(loose).toContain("Test Kids (YouTube) - S01E01 - home video.mp4");
    expect(loose).toContain(
      `Test Kids (YouTube) - S01E02 - Second song [${ids.two}].de.srt`,
    );
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([]);
  });

  const describeAll = () => server.app.jobs.pass("youtube-details");

  test("a channel gets its description and pictures, over the stand-in poster", async () => {
    await fetchLink("https://www.youtube.com/@TestKids");
    const show = join(shows, "Test Kids (YouTube)");
    expect(readFileSync(join(show, "poster.jpg"), "utf8")).toBe("jpeg");
    await describeAll();
    expect(readFileSync(join(show, "poster.jpg"), "utf8")).toEndWith(
      "avatar=s0",
    );
    expect(readFileSync(join(show, "fanart.jpg"), "utf8")).toEndWith(
      "banner=s0",
    );
    expect(readFileSync(join(show, "tvshow.nfo"), "utf8")).toContain(
      "<plot>Songs &amp; stories</plot>",
    );
    const [c] = await channels();
    expect(c).toMatchObject({
      description: "Songs & stories",
      has_poster: true,
    });
  });

  test("a matched folder gets what its videos lack, and keeps its own pictures and words", async () => {
    const old = folder("Old", {
      "poster.jpg": "mine",
      "tvshow.nfo": "<tvshow><title>Mine</title></tvshow>",
      [`a [${ids.one}].mp4`]: "1",
      [`a [${ids.one}].nfo`]:
        "<episodedetails><title>Mine</title><plot>My words</plot><season>1</season><episode>1</episode></episodedetails>",
      [`b [${ids.two}].mp4`]: "2",
    });
    await match(old);
    await describeAll();
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "poster.jpg"), "utf8"),
    ).toBe("mine");
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "tvshow.nfo"), "utf8"),
    ).toContain("<title>Mine (YouTube)</title>");
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "tvshow.nfo"), "utf8"),
    ).toContain("<plot>");
    const season = join(shows, "Test Kids (YouTube)", "Season 02");
    const files = readdirSync(season);
    expect(files.filter((f) => f.endsWith("-thumb.jpg"))).toHaveLength(1);
    const nfo = (id: string) =>
      readFileSync(
        join(
          season,
          files.find((f) => f.endsWith(`[${id}].nfo`))!,
        ),
        "utf8",
      );
    expect(nfo(ids.one)).toContain("<plot>My words</plot>");
    expect(nfo(ids.one)).toContain("<aired>2026-03-04</aired>");
    expect(
      readdirSync(join(shows, "Test Kids (YouTube)")).filter((f) =>
        f.startsWith("."),
      ),
    ).toEqual([]);
  });

  test("one bad picture costs neither the description nor the other one", async () => {
    await server.stop();
    await start({
      ...fake(),
      about: async () => ({
        description: "Songs",
        poster: "https://yt3.googleusercontent.com/avatar=s0",
        backdrop: "https://example.com/b.jpg",
      }),
    });
    await fetchLink(`https://youtu.be/${ids.one}`);
    await describeAll();
    const [c] = await channels();
    expect(c.description).toBe("Songs");
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "poster.jpg"), "utf8"),
    ).toEndWith("avatar=s0");
  });

  test("an NFO's own words stay however they are written", () => {
    const nfo =
      '<tvshow><plot lang="de"><![CDATA[Mine]]></plot><aired></aired></tvshow>';
    const out = withMissing(nfo, [
      ["plot", "Theirs"],
      ["aired", "2026-03-04"],
    ]);
    expect(out).not.toContain("Theirs");
    expect(out.match(/<aired>/g)).toHaveLength(1);
    expect(out).toContain("<aired>2026-03-04</aired>");
  });

  test("YouTube refusing for now costs no try", async () => {
    await server.stop();
    let asked = 0;
    await start({
      ...fake(),
      about: async () => {
        asked++;
        throw new Error("HTTP Error 429: Too Many Requests");
      },
    });
    await fetchLink(`https://youtu.be/${ids.one}`);
    for (let i = 0; i < 5; i++) await describeAll();
    expect(asked).toBeGreaterThanOrEqual(5);
  });

  test("a picture from elsewhere is not fetched, and a failing channel waits before its next try", async () => {
    await server.stop();
    let asked = 0;
    await start({
      ...fake(),
      about: async () => {
        asked++;
        return {
          description: "",
          poster: "https://example.com/a.jpg",
          backdrop: "",
        };
      },
    });
    await fetchLink("https://www.youtube.com/@TestKids");
    for (let i = 0; i < 5; i++) await describeAll();
    expect(asked).toBe(1);
    expect(
      readFileSync(join(shows, "Test Kids (YouTube)", "poster.jpg"), "utf8"),
    ).toBe("jpeg");
  });

  test("only a folder of a series Root folder can be matched", async () => {
    const response = await call("POST", "/youtube/match", {
      path: "/etc",
      url: "https://www.youtube.com/@TestKids",
    });
    expect(response.status).toBe(404);
  });

  const match = (path: string) =>
    call("POST", "/youtube/match", {
      path,
      url: "https://www.youtube.com/@TestKids",
    });
  const folder = (name: string, files: Record<string, string>) => {
    const dir = join(shows, name);
    mkdirSync(dir);
    for (const [file, text] of Object.entries(files))
      writeFileSync(join(dir, file), text);
    return dir;
  };

  test("two videos of one name are both filed, each with its own files", async () => {
    const old = folder("Twins", {
      "clip.mp4": "1",
      "clip.mkv": "2",
      "clip.part 2.mp4": "3",
      "clip.part 2.de.srt": "sub",
    });
    expect((await match(old)).status).toBe(200);
    const season = readdirSync(join(shows, "Test Kids (YouTube)", "Season 01"));
    expect(season.filter((f) => /\.(mp4|mkv)$/.test(f))).toHaveLength(3);
    expect(season.find((f) => f.endsWith(".srt"))).toContain("clip.part 2");
  });

  test("a video already downloaded does not stop the match, and the folder joins the channel", async () => {
    await fetchLink(`https://youtu.be/${ids.two}`);
    const old = folder("Kids old", {
      [`again [${ids.two}].mp4`]: "2",
      [`other [${ids.one}].mp4`]: "1",
    });
    const matched = await match(old);
    expect(matched.status).toBe(200);
    expect(matched.body).toMatchObject({
      matched: 1,
      unmatched: 1,
      channel: { folder: "Test Kids (YouTube)", videos: 3 },
    });
    expect(existsSync(old)).toBe(false);
  });

  test("a title that only ends another is not taken for it", async () => {
    await server.stop();
    const yt = fake();
    await start({
      ...yt,
      channel: async () => ({
        ...listing([]),
        videos: [{ id: ids.one, title: "1 Stunde Lieder" }],
      }),
      playlistsOf: async () => [],
    });
    const old = folder("Songs", { "11 Stunde Lieder.mp4": "x" });
    expect((await match(old)).body).toMatchObject({ matched: 0, unmatched: 1 });
  });

  test("an NFO that is there keeps what it says apart from its numbers", async () => {
    const old = folder("Old", {
      [`a [${ids.one}].mp4`]: "1",
      [`a [${ids.one}].nfo`]:
        "<episodedetails><title>Mine</title><season>2022</season><episode>7</episode></episodedetails>",
    });
    await match(old);
    const season = join(shows, "Test Kids (YouTube)", "Season 02");
    const nfo = readdirSync(season).find(
      (f) => f.endsWith(".nfo") && f !== "season.nfo",
    )!;
    expect(readFileSync(join(season, nfo), "utf8")).toBe(
      "<episodedetails><title>Mine</title><season>2</season><episode>1</episode></episodedetails>",
    );
  });

  test("another downloader's thumbnail, dates and show name are put right", async () => {
    const old = folder("Old", {
      [`a [${ids.one}].mp4`]: "1",
      [`a [${ids.one}].jpg`]: "pic",
      [`a [${ids.one}].nfo`]:
        "<episodedetails><title>Mine</title><showtitle>Old name</showtitle><season>2022</season><episode>7</episode><aired>2025-05-29 00:00:00Z</aired></episodedetails>",
    });
    await match(old);
    const season = join(shows, "Test Kids (YouTube)", "Season 02");
    const file = (end: string) =>
      join(
        season,
        readdirSync(season).find((f) => f.endsWith(end))!,
      );
    expect(readFileSync(file("-thumb.jpg"), "utf8")).toBe("pic");
    const nfo = readFileSync(file(`[${ids.one}].nfo`), "utf8");
    expect(nfo).toContain("<aired>2025-05-29</aired>");
    expect(nfo).toContain("<showtitle>Test Kids</showtitle>");
  });

  test("a channel filed without the marker is renamed, its ties to a TV series dropped", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    // As an earlier Kestrel filed it.
    const marked = join(shows, "Test Kids (YouTube)");
    const old = join(shows, "Test Kids");
    const season = join(old, "Season 01");
    renameSync(marked, old);
    for (const name of readdirSync(season))
      renameSync(
        join(season, name),
        join(season, name.replace(" (YouTube)", "")),
      );
    writeFileSync(
      join(old, "tvshow.nfo"),
      '<tvshow>\n  <title>Test Kids</title>\n  <uniqueid type="tvdb">1</uniqueid>\n</tvshow>\n',
    );
    server.store.db.run("UPDATE youtube_channels SET folder = 'Test Kids'");
    server.store.db.run(
      "UPDATE youtube_videos SET path = replace(path, ' (YouTube)', '')",
    );

    await describeAll();
    expect(existsSync(old)).toBe(false);
    expect(
      readdirSync(join(marked, "Season 01")).filter((f) =>
        f.startsWith("Test Kids (YouTube) - S01E01"),
      ),
    ).toHaveLength(3);
    const nfo = readFileSync(join(marked, "tvshow.nfo"), "utf8");
    expect(nfo).toContain("<title>Test Kids (YouTube)</title>");
    expect(nfo).not.toContain("tvdb");
    const [c] = await channels();
    expect(c).toMatchObject({
      title: "Test Kids",
      folder: "Test Kids (YouTube)",
    });
    const detail = await call("GET", `/youtube/channels/${c.id}`);
    const id = detail.body.seasons[0].videos[0].id;
    expect((await call("DELETE", `/youtube/videos/${id}`)).status).toBe(204);
    expect(
      readdirSync(join(marked, "Season 01")).filter((f) =>
        f.includes("S01E01"),
      ),
    ).toEqual([]);
  });

  test("a video Kestrel did not file keeps its channel from being deleted", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    const [{ id }] = await channels();
    writeFileSync(join(shows, "Test Kids (YouTube)", "mine.mkv"), "x");
    expect((await call("DELETE", `/youtube/channels/${id}`)).status).toBe(409);
    expect(existsSync(join(shows, "Test Kids (YouTube)", "mine.mkv"))).toBe(
      true,
    );
  });

  test("nothing is deleted or written under a Root folder that is not there", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    const [{ id }] = await channels();
    renameSync(shows, `${shows}.gone`);
    expect((await call("DELETE", `/youtube/channels/${id}`)).status).toBe(409);
    expect((await fetchLink(`https://youtu.be/${ids.two}`)).status).toBe(
      "failed",
    );
    expect(existsSync(shows)).toBe(false);
  });

  test("a folder that holds a Root folder is not offered", async () => {
    const outer = folder("nested", { "x.mp4": "x" });
    const inner = join(outer, "films");
    mkdirSync(inner);
    const changed = await call("PATCH", "/settings/root-folders", {
      movies: [inner],
    });
    expect(changed.status).toBe(200);
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([]);
  });
});

/** A stand-in for the yt-dlp program. */
function script(dir: string, body: string): string {
  const path = join(dir, "yt-dlp");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("yt-dlp", () => {
  test("a listing is read from its JSON, without streams still to come", async () => {
    const path = script(
      tempDir(),
      `echo '{"channel_id":"UCx","channel":"X","entries":[{"id":"a","title":"A"},{"id":"b","live_status":"is_upcoming"}]}'`,
    );
    expect(await createYtDlp(() => path).channel("@x", 5)).toEqual({
      channelId: "UCx",
      channelName: "X",
      title: "",
      videos: [{ id: "a", title: "A" }],
    });
  });

  test("its own error line is the message", async () => {
    const path = script(
      tempDir(),
      `echo 'WARNING: x' >&2; echo 'ERROR: Video unavailable' >&2; exit 1`,
    );
    await expect(createYtDlp(() => path).video(ids.one)).rejects.toThrow(
      "Video unavailable",
    );
  });

  test("a stream on air is not recorded", async () => {
    const path = script(
      tempDir(),
      `echo '{"id":"a","channel_id":"UCx","live_status":"is_live"}'`,
    );
    await expect(createYtDlp(() => path).video(ids.one)).rejects.toThrow(
      "has not ended",
    );
  });

  // The program yt-dlp starts holds the output open: stopping only the starter would wait for it.
  test("a stop ends what yt-dlp started too", async () => {
    const path = script(tempDir(), "sleep 60 & wait");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    await expect(
      createYtDlp(() => path).video(ids.one, stop.signal),
    ).rejects.toThrow();
  });

  test("the own copy is updated, and dropped when the update does not start", async () => {
    const image = tempDir();
    const config = tempDir();
    // `-U` rewrites the program, as the real one does.
    const shipped = script(
      image,
      `if [ "$1" = -U ]; then sed -i 's/^v=1$/v=2/' "$0"; exit 0; fi\nv=1\necho $v`,
    );
    const copy = ytDlpCopy(config, () => shipped);
    expect(copy.path()).toBe(shipped);
    expect(await copy.update()).toBe("2");
    expect(copy.path()).toBe(join(config, "bin", "yt-dlp"));

    script(
      join(config, "bin"),
      `if [ "$1" = -U ]; then echo 'exit 1' > "$0"; exit 0; fi\necho 3`,
    );
    await expect(copy.update()).rejects.toThrow("did not start");
    expect(copy.path()).toBe(shipped);
  });
});
