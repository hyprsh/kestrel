import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { openStore } from "../../src/db/store.ts";
import { createDocuments } from "../../src/settings/documents.ts";
import { episodeStem, safeName, withMissing } from "../../src/youtube/files.ts";
import { madeForKids } from "../../src/youtube/kids.ts";
import { parseLink } from "../../src/youtube/links.ts";
import {
  createYtDlp,
  YoutubeRefused,
  type YtDlp,
  ytDlpCopy,
  ytDlpUpdates,
} from "../../src/youtube/ytdlp.ts";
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
    album: () => Promise.reject(new Error("not asked here")),
    albums: () => Promise.reject(new Error("not asked here")),
    audio: () => Promise.reject(new Error("not asked here")),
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
  const forKids = new Set<string>();
  const unaskable = new Set<string>();
  const asked = new Set<string>();
  const pauses: number[] = [];

  async function start(ytdlp: YtDlp) {
    const dir = tempDir();
    shows = join(dir, "media", "tv");
    mkdirSync(shows, { recursive: true });
    server = startApp({
      dir,
      ytdlp,
      youtubeSleep: async (ms) => void pauses.push(ms),
      pictureFetch: (async (url: string) => {
        const watched = /watch\?v=(.+)$/.exec(url)?.[1];
        if (watched) asked.add(watched);
        if (watched && unaskable.has(watched))
          return new Response("", { status: 429 });
        if (watched)
          return new Response(
            `{"playbackMode":"PLAYBACK_MODE_${forKids.has(watched) ? "PAUSED_ONLY" : "ALLOW"}"}`,
          );
        return new Response(
          new Uint8Array([0xff, 0xd8, ...Buffer.from(url.slice(-9))]),
        );
      }) as typeof fetch,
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

  beforeEach(() => {
    forKids.clear();
    unaskable.clear();
    asked.clear();
    pauses.length = 0;
    return start(fake());
  });
  afterEach(async () => {
    setSystemTime();
    await server.stop();
  });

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

  test("a download names the show it went into and when it ended", async () => {
    setSystemTime(new Date("2026-03-04T10:00:00Z"));
    const made = await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${ids.one}`,
      show: "Bedtime",
    });
    expect(made.body).toMatchObject({ channel_id: null, finished_at: null });
    await passAfter(30);
    const [{ id }] = await channels();
    expect(await queue()).toMatchObject([
      { channel_id: id, finished_at: "2026-03-04T10:30:00.000Z" },
    ]);
    await call("PUT", `/youtube/channels/${id}/title`, { title: "Night" });
    expect(await queue()).toMatchObject([{ channel_id: id }]);
    expect(
      (await call("DELETE", `/youtube/channels/${id}`)).status,
    ).toBeLessThan(300);
    expect(await queue()).toMatchObject([{ status: "done", channel_id: null }]);
  });

  test("a download names its show while it waits, and the one that has the video", async () => {
    const ask = async (url: string, show = "") =>
      (await call("POST", "/youtube/downloads", { url, show })).body;
    await ask(`https://youtu.be/${ids.one}`, "Bedtime");
    await ask(`https://youtu.be/${ids.two}`, "Trips");
    await pass();
    const shown = Object.fromEntries(
      (await channels()).map((c: { title: string; id: number }) => [
        c.title,
        c.id,
      ]),
    );
    const again = await ask(`https://youtu.be/${ids.one}`, "trips");
    expect(again).toMatchObject({ status: "queued", channel_id: shown.Trips });
    await pass();
    expect((await queue())[0]).toMatchObject({
      id: again.id,
      status: "done",
      channel_id: shown.Bedtime,
    });
  });

  test("a playlist that waits stays in its show, as does one queued before the show was there", async () => {
    await server.stop();
    const base = fake();
    await start({
      ...base,
      async download(id, dir) {
        if (id === ids.three) throw new YoutubeRefused();
        return base.download(id, dir);
      },
      playlist: async () => listing([ids.one, ids.two, ids.three], "Stories"),
    });
    const ask = (url: string, show: string) =>
      call("POST", "/youtube/downloads", { url, show });
    await ask(`https://youtu.be/${ids.one}`, "Bedtime");
    await pass();
    for (const list of ["PLa", "PLb"])
      await ask(`https://www.youtube.com/playlist?list=${list}`, "Trips");
    await pass();
    const trips = (await channels()).find(
      (c: { title: string }) => c.title === "Trips",
    ).id;
    expect(await queue()).toMatchObject([
      { status: "queued", done: 0, channel_id: trips },
      { status: "queued", done: 2, channel_id: trips },
      { status: "done" },
    ]);
    // The other brings nothing before it is refused, and its first video is in another show.
    await call("DELETE", `/youtube/downloads/${(await queue())[1].id}`);
    await passAfter(6);
    expect(await queue()).toMatchObject([
      { status: "queued", done: 2, channel_id: trips },
      { status: "done" },
    ]);
  });

  test("a download keeps its show while it is looked up, and when that fails", async () => {
    await server.stop();
    let during: unknown;
    await start({
      ...fake(),
      playlist: async () => {
        during = (await queue())[0];
        throw new Error("This playlist does not exist");
      },
    });
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${ids.one}`,
      show: "Bedtime",
    });
    await pass();
    const [{ id }] = await channels();
    await call("POST", "/youtube/downloads", {
      url: "https://www.youtube.com/playlist?list=PLgone",
      show: "Bedtime",
    });
    await pass();
    expect(during).toMatchObject({ status: "running", channel_id: id });
    expect((await queue())[0]).toMatchObject({
      status: "failed",
      channel_id: id,
    });
  });

  test("a failed download has its show and end too", async () => {
    await server.stop();
    await start(fake([ids.bad, ids.one]));
    const failed = await fetchLink("https://www.youtube.com/@TestKids");
    const [{ id }] = await channels();
    expect(failed).toMatchObject({ status: "failed", channel_id: id });
    expect(failed.finished_at).not.toBeNull();
  });

  test("one video that fails does not lose the others", async () => {
    await server.stop();
    await start(fake([ids.bad, ids.one]));
    const download = await fetchLink("https://www.youtube.com/@TestKids");
    expect(download).toMatchObject({ status: "failed", done: 1, total: 2 });
    expect(download.error).toContain("Join this channel");
    expect(await channels()).toMatchObject([{ videos: 1 }]);
  });

  test("a pause is kept between two downloads, and none for what is there", async () => {
    await fetchLink("https://www.youtube.com/@TestKids");
    expect(pauses).toHaveLength(1);
    // Another request is not a way around it.
    await fetchLink(`https://youtu.be/${ids.three}`);
    expect(pauses).toHaveLength(2);
    await fetchLink("https://www.youtube.com/@TestKids");
    expect(pauses).toHaveLength(2);
    for (const ms of pauses) {
      expect(ms).toBeGreaterThan(5_000);
      expect(ms).toBeLessThanOrEqual(20_000);
    }
  });

  /** Moves the clock on and makes a pass. */
  const passAfter = (minutes: number) => {
    setSystemTime(Date.now() + minutes * 60_000);
    return pass();
  };
  const queue = async () =>
    (await call("GET", "/youtube/downloads")).body.downloads;

  test("YouTube refusing makes the download wait, and it goes on by itself", async () => {
    await server.stop();
    const tried: string[] = [];
    let refuses = true;
    const base = fake([ids.three, ids.two, ids.one]);
    await start({
      ...base,
      async download(id, dir) {
        tried.push(id);
        if (refuses && id !== ids.one) throw new YoutubeRefused();
        return base.download(id, dir);
      },
    });
    const waits = await fetchLink("https://www.youtube.com/@TestKids");
    expect(waits).toMatchObject({
      status: "queued",
      done: 1,
      total: 3,
      error: "",
    });
    const left = Date.parse(waits.next_try_at) - Date.now();
    expect(left).toBeGreaterThan(4 * 60_000);
    expect(left).toBeLessThanOrEqual(5 * 60_000);
    await passAfter(4);
    expect(tried).toEqual([ids.one, ids.two]);
    refuses = false;
    await passAfter(2);
    expect(await queue()).toMatchObject([
      { status: "done", done: 3, next_try_at: null },
    ]);
    expect(tried).toEqual([ids.one, ids.two, ids.two, ids.three]);
  });

  test("the whole queue waits, longer each time, and then fails", async () => {
    await server.stop();
    let asked = 0;
    const refuse = async () => {
      asked++;
      throw new YoutubeRefused();
    };
    await start({ ...fake(), playlist: refuse, channel: refuse });
    await fetchLink("https://www.youtube.com/@TestKids");
    // With a playlist it cannot read, the video would be filed outside its season.
    const url = `https://www.youtube.com/watch?v=${ids.one}&list=PLstories`;
    expect(await fetchLink(url)).toMatchObject({ status: "queued" });
    expect((await queue())[0].next_try_at).not.toBeNull();
    expect(asked).toBe(1);
    for (const [minutes, times] of [
      [6, 2],
      [14, 2],
      [2, 3],
      [58, 3],
    ] as const) {
      await passAfter(minutes);
      expect(asked).toBe(times);
      expect(await queue()).toMatchObject([
        { status: "queued" },
        { status: "queued" },
      ]);
    }
    await passAfter(3);
    expect(asked).toBe(4);
    for (const d of await queue()) {
      expect(d).toMatchObject({ status: "failed", next_try_at: null });
      expect(d.error).toContain("YouTube still refuses");
    }
    expect(await channels()).toEqual([]);
  });

  test("a video that comes starts the waits anew", async () => {
    await server.stop();
    const base = fake([ids.three, ids.two, ids.one]);
    let turn = 0;
    await start({
      ...base,
      async download(id, dir) {
        // Each video is refused twice before it comes.
        if (++turn % 3) throw new YoutubeRefused();
        return base.download(id, dir);
      },
    });
    await fetchLink("https://www.youtube.com/@TestKids");
    for (const minutes of [6, 16, 6, 16, 6, 16]) await passAfter(minutes);
    expect(await queue()).toMatchObject([{ status: "done", done: 3 }]);
  });

  test("an earlier refusal does not shorten a later request's waits", async () => {
    await server.stop();
    let refuses = true;
    await start({
      ...fake(),
      channel: async () => {
        if (refuses) throw new YoutubeRefused();
        return listing([]);
      },
    });
    const link = "https://www.youtube.com/@TestKids";
    const minutesLeft = (d: { next_try_at: string }) =>
      Math.round((Date.parse(d.next_try_at) - Date.now()) / 60_000);
    const refusedTwice = async () => {
      const first = await fetchLink(link);
      expect(minutesLeft(first)).toBe(5);
      await passAfter(6);
      expect(minutesLeft((await queue())[0])).toBe(15);
      return first.id;
    };
    await call("DELETE", `/youtube/downloads/${await refusedTwice()}`);
    setSystemTime(Date.now() + 16 * 60_000);
    // Removed, or ended for another reason: the next one starts with the short wait.
    await refusedTwice();
    refuses = false;
    await passAfter(16);
    expect(await queue()).toMatchObject([{ status: "failed" }]);
    refuses = true;
    expect(minutesLeft(await fetchLink(link))).toBe(5);
  });

  test("a title that reads like a refusal is not one", async () => {
    await server.stop();
    const list = listing([ids.bad, ids.one]);
    list.videos[0]!.title = "HTTP Error 429 explained";
    await start({ ...fake(), channel: async () => list });
    expect(await fetchLink("https://www.youtube.com/@TestKids")).toMatchObject({
      status: "failed",
      done: 1,
      next_try_at: null,
    });
  });

  test("a wait keeps the count, and does not bring back what was deleted in it", async () => {
    await server.stop();
    const base = fake();
    let refuses = true;
    let listed = true;
    await start({
      ...base,
      channel: async (...args) => {
        if (!listed) throw new YoutubeRefused();
        return base.channel(...args);
      },
      async download(id, dir) {
        if (refuses && id === ids.two) throw new YoutubeRefused();
        return base.download(id, dir);
      },
    });
    await fetchLink("https://www.youtube.com/@TestKids");
    const [{ id, cover_video_id }] = await channels();
    await call("DELETE", `/youtube/videos/${cover_video_id}`);
    listed = false;
    await passAfter(6);
    expect(await queue()).toMatchObject([
      { status: "queued", done: 1, total: 2 },
    ]);
    listed = true;
    refuses = false;
    await passAfter(16);
    expect(await queue()).toMatchObject([{ status: "done", done: 2 }]);
    const { body } = await call("GET", `/youtube/channels/${id}`);
    expect(
      body.seasons[0].videos.map((v: { title: string }) => v.title),
    ).toEqual([titles[ids.two]]);
  });

  test("a download that waits for YouTube can be stopped", async () => {
    await server.stop();
    await start({
      ...fake(),
      channel: async () => {
        throw new YoutubeRefused();
      },
    });
    const { id } = await fetchLink("https://www.youtube.com/@TestKids");
    expect((await call("DELETE", `/youtube/downloads/${id}`)).status).toBe(204);
    await passAfter(6);
    expect(await queue()).toEqual([]);
  });

  test("a refused playlist still remembers the show chosen for it", async () => {
    await server.stop();
    await start({
      ...fake(),
      download: async () => {
        throw new YoutubeRefused();
      },
    });
    server.store.db.run(
      "INSERT INTO youtube_channels (youtube_id, title, root_folder, folder, added_at) VALUES ('show:x', 'Evenings', ?, 'Evenings (YouTube)', 0)",
      [shows],
    );
    const url = "https://www.youtube.com/playlist?list=PLstories";
    await call("POST", "/youtube/downloads", { url, show: "Evenings" });
    await pass();
    expect(
      (await call("GET", `/youtube/lookup?url=${encodeURIComponent(url)}`))
        .body,
    ).toEqual({ show: "Evenings" });
  });

  test("a list's videos for paying members only are left out", async () => {
    await server.stop();
    const list = listing([ids.bad, ids.one]);
    list.videos[0] = { ...list.videos[0]!, membersOnly: true } as never;
    await start({ ...fake(), channel: async () => list });
    expect(await fetchLink("https://www.youtube.com/@TestKids")).toMatchObject({
      status: "done",
      done: 1,
      total: 1,
    });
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

  test("the matcher leaves out folders named like a Movie or Series", async () => {
    for (const name of ["Heidi (1974)", "Some Show {tvdb-1}", "Kids old"]) {
      mkdirSync(join(shows, name));
      writeFileSync(join(shows, name, "one.mkv"), "1");
    }
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([
      { path: join(shows, "Kids old"), name: "Kids old", videos: 1 },
    ]);
  });

  test("the matcher leaves out a channel's folder listed under another spelling", async () => {
    await fetchLink("https://www.youtube.com/@TestKids");
    const [{ folder }] = await channels();
    const listed = join(shows, folder.toUpperCase());
    renameSync(join(shows, folder), listed);
    symlinkSync(listed, join(shows, folder));
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([]);
  });

  test("the matcher leaves out a folder with a video a Version holds", async () => {
    const kids = join(shows, "Kids old");
    mkdirSync(join(kids, "inner"), { recursive: true });
    writeFileSync(join(kids, "inner", "one.mkv"), "1");
    // The row alone: which Version holds it does not matter here.
    server.store.db.run("PRAGMA foreign_keys = OFF");
    server.store.db.run(
      "INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (1, ?, 1, 'one', 0)",
      [join(kids, "inner", "one.mkv")],
    );
    expect((await call("GET", "/youtube/folders")).body.folders).toEqual([]);
    const res = await call("POST", "/youtube/match", {
      path: kids,
      url: "https://www.youtube.com/@TestKids",
    });
    expect(res.status).toBe(404);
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
        throw new YoutubeRefused();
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

  const showsNow = async () =>
    (await channels()).map((c: { title: string; videos: number }) => [
      c.title,
      c.videos,
    ]);
  const lookUp = async (url: string) =>
    (await call("GET", `/youtube/lookup?url=${encodeURIComponent(url)}`)).body
      .show;

  test("a playlist goes into the show chosen for it, and is remembered", async () => {
    const list = "https://www.youtube.com/playlist?list=PLstories";
    expect(await lookUp(list)).toBe("Test Kids");
    await call("POST", "/youtube/downloads", { url: list, show: " Stories " });
    await pass();
    expect(await showsNow()).toEqual([["Stories", 2]]);
    const nfo = readFileSync(
      join(shows, "Stories (YouTube)", "tvshow.nfo"),
      "utf8",
    );
    expect(nfo).toContain("<title>Stories (YouTube)</title>");
    expect(nfo).not.toContain("uniqueid");
    // Its own picture, from a video: it has no channel to have one from.
    await server.app.jobs.pass("youtube-details");
    expect(existsSync(join(shows, "Stories (YouTube)", "poster.jpg"))).toBe(
      true,
    );

    expect(await lookUp(list)).toBe("Stories");
    expect(await lookUp("https://www.youtube.com/@TestKids")).toBe("Test Kids");
    // Choosing the channel again is remembered only where it files something; all of these are filed already.
    await call("POST", "/youtube/downloads", { url: list, show: "Test Kids" });
    await pass();
    expect(await lookUp(list)).toBe("Stories");
  });

  test("a show takes videos of any link by its name, whatever the case", async () => {
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${ids.one}`,
      show: "Stories",
    });
    await pass();
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${ids.two}`,
      show: "stories",
    });
    await pass();
    expect(await showsNow()).toEqual([["Stories", 2]]);
  });

  test("a matched folder can become its own show, and its playlist follows it", async () => {
    const folder = join(shows, "Stories");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${titles[ids.one]} [${ids.one}].mp4`), "1");
    writeFileSync(join(folder, `${titles[ids.three]} [${ids.three}].mp4`), "3");
    const res = await call("POST", "/youtube/match", {
      path: folder,
      url: "https://www.youtube.com/@TestKids",
      show: "Stories",
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ matched: 2, unmatched: 0 });
    expect(await showsNow()).toEqual([["Stories", 2]]);
    expect(readdirSync(shows)).toEqual(["Stories (YouTube)"]);
    await server.app.jobs.pass("youtube-details");
    expect(existsSync(join(shows, "Stories (YouTube)", "poster.jpg"))).toBe(
      true,
    );
    // Nothing is downloaded again.
    const list = "https://www.youtube.com/playlist?list=PLstories";
    expect(await lookUp(list)).toBe("Stories");
    expect(await fetchLink(list)).toMatchObject({ status: "done" });
    expect(await showsNow()).toEqual([["Stories", 2]]);
  });

  const nfo = () =>
    readFileSync(join(shows, "Test Kids (YouTube)", "tvshow.nfo"), "utf8");
  const theShow = async () => (await channels())[0];
  const choose = async (rating: string | null) =>
    call("PUT", `/youtube/channels/${(await theShow()).id}/rating`, { rating });

  test("a show of videos made for kids is rated for them, until one that is not joins", async () => {
    forKids.add(ids.one).add(ids.two);
    await fetchLink("https://www.youtube.com/@TestKids");
    expect(nfo()).toContain("<mpaa>TV-Y</mpaa>");
    expect(await theShow()).toMatchObject({
      rating: "TV-Y",
      chosen_rating: null,
    });
    await fetchLink("https://www.youtube.com/playlist?list=PLstories");
    // Named as none, so that a media server drops the one it has.
    expect(nfo()).toContain("<mpaa>NR</mpaa>");
    expect(await theShow()).toMatchObject({
      rating: "",
      rating_by_hand: false,
    });
  });

  test("a chosen rating stays, and can be given back to Kestrel", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    expect(nfo()).not.toContain("<mpaa>");
    expect((await choose("TV-PG")).status).toBe(200);
    expect(nfo()).toContain("<mpaa>TV-PG</mpaa>");
    forKids.add(ids.two);
    await fetchLink(`https://youtu.be/${ids.two}`);
    await server.app.jobs.pass("youtube-details");
    expect(nfo()).toContain("<mpaa>TV-PG</mpaa>");
    await choose("");
    expect(nfo()).toContain("<mpaa>NR</mpaa>");
    expect(await theShow()).toMatchObject({ rating: "", chosen_rating: "" });
    await choose("TV-14");
    await choose(null);
    expect(nfo()).toContain("<mpaa>NR</mpaa>");
    expect(await theShow()).toMatchObject({ chosen_rating: null });
  });

  test("a matched folder is rated too, and a rating written by hand stays", async () => {
    forKids.add(ids.one);
    const folder = join(shows, "Songs");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `x [${ids.one}].mp4`), "1");
    await call("POST", "/youtube/match", {
      path: folder,
      url: "https://www.youtube.com/@TestKids",
    });
    await server.app.jobs.pass("youtube-details");
    expect(nfo()).toContain("<mpaa>TV-Y</mpaa>");
    const path = join(shows, "Test Kids (YouTube)", "tvshow.nfo");
    writeFileSync(path, nfo().replace("TV-Y", "FSK 6"));
    await server.app.jobs.pass("youtube-details");
    expect(nfo()).toContain("<mpaa>FSK 6</mpaa>");
  });

  test("a rating written by hand stays, whatever it looks like", async () => {
    forKids.add(ids.two);
    await fetchLink(`https://youtu.be/${ids.one}`);
    const path = join(shows, "Test Kids (YouTube)", "tvshow.nfo");
    for (const written of [
      "<mpaa>TV-Y</mpaa>",
      '<mpaa lang="de">FSK 12</mpaa>',
      "<mpaa></mpaa><certification><![CDATA[FSK 12]]></certification>",
    ]) {
      writeFileSync(path, `<tvshow>\n  ${written}\n</tvshow>\n`);
      await server.app.jobs.pass("youtube-details");
      expect(nfo()).toContain(written);
    }
    expect(await theShow()).toMatchObject({
      rating: "FSK 12",
      rating_by_hand: true,
    });
  });

  test("an unknown or unidentified video ends a show's own kids rating", async () => {
    forKids.add(ids.one);
    await fetchLink(`https://youtu.be/${ids.one}`);
    expect(nfo()).toContain("<mpaa>TV-Y</mpaa>");
    const folder = join(shows, "Extra");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "home film.mp4"), "1");
    await call("POST", "/youtube/match", {
      path: folder,
      url: "https://www.youtube.com/@TestKids",
    });
    expect(nfo()).toContain("<mpaa>NR</mpaa>");
  });

  test("a second copy in another show counts for that show's rating", async () => {
    forKids.add(ids.one).add(ids.three);
    await fetchLink(`https://youtu.be/${ids.one}`);
    const folder = join(shows, "Stories");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `a [${ids.one}].mp4`), "1");
    writeFileSync(join(folder, `b [${ids.three}].mp4`), "3");
    await call("POST", "/youtube/match", {
      path: folder,
      url: "https://www.youtube.com/@TestKids",
      show: "Stories",
    });
    await server.app.jobs.pass("youtube-details");
    expect(
      readFileSync(join(shows, "Stories (YouTube)", "tvshow.nfo"), "utf8"),
    ).toContain("<mpaa>TV-Y</mpaa>");
  });

  test("a renamed show takes its folder, files and NFOs, and stays the channel's", async () => {
    forKids.add(ids.one).add(ids.two);
    await fetchLink(`https://youtu.be/${ids.one}`);
    const { id } = await theShow();
    const rename = (title: string) =>
      call("PUT", `/youtube/channels/${id}/title`, { title });
    expect((await rename("  ")).status).toBe(422);
    expect((await rename("Little Ones")).body).toMatchObject({
      title: "Little Ones",
      youtube_id: channelId,
      rating: "TV-Y",
    });
    expect(readdirSync(shows)).toEqual(["Little Ones (YouTube)"]);
    const folder = join(shows, "Little Ones (YouTube)");
    expect(readFileSync(join(folder, "tvshow.nfo"), "utf8")).toContain(
      "<title>Little Ones (YouTube)</title>",
    );
    await fetchLink(`https://youtu.be/${ids.two}`);
    await server.app.jobs.pass("youtube-details");
    expect(await showsNow()).toEqual([["Little Ones", 2]]);
    const season = join(folder, "Season 01");
    const files = readdirSync(season).filter((f) => f !== "season.nfo");
    expect(files).toHaveLength(6);
    for (const file of files) {
      expect(file).toStartWith("Little Ones (YouTube) - ");
      if (file.endsWith(".nfo"))
        expect(readFileSync(join(season, file), "utf8")).toContain(
          "<showtitle>Little Ones</showtitle>",
        );
    }
    const res = await call("GET", `/youtube/channels/${id}`);
    expect(res.body.seasons[0].videos).toHaveLength(2);
  });

  test("a rename that cannot finish changes nothing", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    const { id } = await theShow();
    const season = join(shows, "Test Kids (YouTube)", "Season 01");
    const video = readdirSync(season).find((f) => f.endsWith(".mp4"))!;
    writeFileSync(
      join(season, video.replace("Test Kids", "Little Ones")),
      "in the way",
    );
    const before = readdirSync(season).sort();
    const res = await call("PUT", `/youtube/channels/${id}/title`, {
      title: "Little Ones",
    });
    expect(res.status).toBe(409);
    expect(readdirSync(shows)).toEqual(["Test Kids (YouTube)"]);
    expect(readdirSync(season).sort()).toEqual(before);
    expect(nfo()).toContain("<title>Test Kids (YouTube)</title>");
    expect(await showsNow()).toEqual([["Test Kids", 1]]);
  });

  test("No rating chosen is written where an older rating was only removed", async () => {
    await fetchLink(`https://youtu.be/${ids.one}`);
    expect(nfo()).not.toContain("<mpaa>");
    await choose("");
    expect(nfo()).toContain("<mpaa>NR</mpaa>");
  });

  test("a show is not renamed to another show's name", async () => {
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${ids.one}`,
      show: "Stories",
    });
    await pass();
    await fetchLink(`https://youtu.be/${ids.two}`);
    const { id } = (await channels()).find(
      (c: { title: string }) => c.title === "Test Kids",
    );
    const res = await call("PUT", `/youtube/channels/${id}/title`, {
      title: "stories",
    });
    expect(res.status).toBe(409);
  });

  test("three videos that cannot be asked about do not hold up the rest", async () => {
    const all = [ids.one, ids.two, ids.three, "ccccccccccc"];
    for (const id of all) forKids.add(id);
    for (const id of all.slice(0, 3)) unaskable.add(id);
    titles.ccccccccccc = "Fourth";
    await server.stop();
    await start(fake([...all].reverse()));
    const folder = join(shows, "Songs");
    mkdirSync(folder, { recursive: true });
    for (const id of all) writeFileSync(join(folder, `x [${id}].mp4`), "1");
    await call("POST", "/youtube/match", {
      path: folder,
      url: "https://www.youtube.com/@TestKids",
    });
    await server.app.jobs.pass("youtube-details");
    await server.app.jobs.pass("youtube-details");
    expect(asked.has("ccccccccccc")).toBe(true);
    unaskable.clear();
    await server.app.jobs.pass("youtube-details");
    expect(nfo()).toContain("<mpaa>TV-Y</mpaa>");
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
      `echo '{"channel_id":"UCx","channel":"X","entries":[{"id":"a","title":"A"},{"id":"b","live_status":"is_upcoming"},{"id":"c","title":"C","availability":"subscriber_only"}]}'`,
    );
    expect(await createYtDlp(() => path).channel("@x", 5)).toEqual({
      channelId: "UCx",
      channelName: "X",
      title: "",
      videos: [
        { id: "a", title: "A" },
        { id: "c", title: "C", membersOnly: true },
      ],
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

  test("a refusal of the server is told from a video's own trouble", async () => {
    const asks = (said: string) =>
      createYtDlp(() =>
        script(tempDir(), `echo "ERROR: [youtube] x: ${said}" >&2; exit 1`),
      ).video(ids.one);
    for (const refusal of [
      "HTTP Error 429: Too Many Requests",
      "Sign in to confirm you’re not a bot. Use --cookies-from-browser",
      "Video unavailable. This content isn’t available, try again later",
    ]) {
      const error = await asks(refusal).catch((e) => e);
      expect(error).toBeInstanceOf(YoutubeRefused);
      expect(error.message).toContain("YouTube sign-in");
      expect(error.message).not.toContain("--cookies");
    }
    const age = await asks(
      "Sign in to confirm your age. Use --cookies-from-browser",
    ).catch((e) => e);
    expect(age).not.toBeInstanceOf(YoutubeRefused);
    expect(age.message).toBe("[youtube] x: Sign in to confirm your age.");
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

test("yt-dlp is updated once a day, also across restarts, and a failed update is tried again", async () => {
  const documents = createDocuments(openStore(tempDir()));
  const hour = 3_600_000;
  let at = Date.UTC(2026, 2, 4);
  let asked = 0;
  let fails = true;
  const update = async () => {
    asked++;
    if (fails) throw new Error("rate limit exceeded");
    return "2";
  };
  // A new loop each time, as after a restart.
  const pass = async () =>
    ytDlpUpdates({ update }, documents, () => at).run({
      signal: new AbortController().signal,
      progress() {},
      outcome() {},
    });

  await expect(pass()).rejects.toThrow("rate limit");
  fails = false;
  at += hour;
  await pass();
  at += 23 * hour;
  await pass();
  expect(asked).toBe(2);
  at += hour;
  await pass();
  expect(asked).toBe(3);
});

test("made for kids is read off the watch page, and unknown without it", async () => {
  const get = (body: string, status = 200) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;
  const mode = (m: string) => `${"x".repeat(9000)}"playbackMode":"${m}",`;
  expect(await madeForKids("a", get(mode("PLAYBACK_MODE_PAUSED_ONLY")))).toBe(
    1,
  );
  expect(await madeForKids("a", get(mode("PLAYBACK_MODE_ALLOW")))).toBe(0);
  expect(await madeForKids("a", get("<html>"))).toBe(-1);
  expect(await madeForKids("a", get("", 404))).toBe(-1);

  const sent = (to: string) => {
    let asked = 0;
    return (async () =>
      asked++
        ? new Response(mode("PLAYBACK_MODE_PAUSED_ONLY"))
        : new Response(null, {
            status: 302,
            headers: { location: to },
          })) as unknown as typeof fetch;
  };
  expect(await madeForKids("a", sent("/shorts/a"))).toBe(1);
  await expect(
    madeForKids("a", sent("https://www.google.com/sorry/index?q=1")),
  ).rejects.toThrow(YoutubeRefused);
  await expect(madeForKids("a", get("", 429))).rejects.toThrow(YoutubeRefused);
});
