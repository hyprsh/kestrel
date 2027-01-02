import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { YoutubeRefused, type YtDlp } from "../../src/youtube/ytdlp.ts";
import { startApp, tempDir } from "../support.ts";

const channelId = "UC0000000000000000000000";
const channelLink = "https://www.youtube.com/@TestKids";
const listLink = "https://www.youtube.com/playlist?list=PLstories";
/** The id of a video called by one letter. */
const id = (name: string) => name.repeat(11);

describe("following", () => {
  let server: ReturnType<typeof startApp>;
  let call: Awaited<ReturnType<ReturnType<typeof startApp>["admin"]>>;
  let shows: string;
  /** What YouTube has now: a channel's newest first, a playlist in its order, a lower-case letter a video. */
  let inChannel: string;
  let inList: string;
  let membersOnly: string;
  let refuses: boolean;
  let broken: string;
  let notForKids: string;
  let silent: boolean;
  let pageRefused: boolean;
  let pages: string[];
  /** What happens in the pause between two downloads. */
  let inPause: () => unknown;
  let free: number;
  /** Every request to yt-dlp. */
  let asked: string[];

  const listing = (videos: string, title = "") => ({
    channelId,
    channelName: "Test Kids",
    title,
    videos: [...videos].map((v) => ({
      id: id(v),
      title: `Video ${v}`,
      ...(membersOnly.includes(v) && { membersOnly: true }),
    })),
  });
  const ask = (what: string) => {
    asked.push(what);
    if (refuses) throw new YoutubeRefused("Signing in can help.");
  };
  const ytdlp: YtDlp = {
    about: async () => ({ description: "", poster: "", backdrop: "" }),
    details: async () => {
      throw new Error("not asked here");
    },
    async video(v) {
      ask("video");
      return listing(v[0]!);
    },
    async playlist() {
      ask("playlist");
      return listing(inList, "Stories");
    },
    async channel() {
      ask("channel");
      return listing(inChannel);
    },
    album: () => Promise.reject(new Error("not asked here")),
    albums: () => Promise.reject(new Error("not asked here")),
    audio: () => Promise.reject(new Error("not asked here")),
    playlistsOf: async () => [],
    channels: async () => [],
    async download(v, dir) {
      ask(v[0]!);
      if (broken.includes(v[0]!)) throw new Error("This video is broken");
      writeFileSync(join(dir, "video.mp4"), "video");
      return {
        channelId,
        channelName: "Test Kids",
        title: `Video ${v[0]}`,
        description: "About it",
        aired: "2026-03-04",
        video: join(dir, "video.mp4"),
        thumbnail: "",
      };
    },
  };

  async function start(dir = tempDir()) {
    shows = join(dir, "media", "tv");
    mkdirSync(shows, { recursive: true });
    server = startApp({
      dir,
      ytdlp,
      youtubeSleep: async () => void (await inPause()),
      youtubeDisk: () => ({ free, total: 2 ** 40, filesystem: null }),
      pictureFetch: (async (url: string) => {
        const watched = /watch\?v=(.)/.exec(url)?.[1];
        if (silent || !watched) return new Response("", { status: 503 });
        pages.push(watched);
        if (pageRefused) return new Response("", { status: 429 });
        return new Response(
          `{"playbackMode":"PLAYBACK_MODE_${notForKids.includes(watched) ? "ALLOW" : "PAUSED_ONLY"}"}`,
        );
      }) as typeof fetch,
    });
  }
  /** What the two jobs do after some hours. */
  async function after(hours: number) {
    setSystemTime(Date.now() + hours * 3_600_000);
    await server.app.jobs.pass("youtube-follow");
    await server.app.jobs.pass("youtube");
  }
  /** A day goes by, in which the lists are looked at and what is new is downloaded. */
  async function day() {
    for (let i = 0; i < 4; i++) await after(6.5);
  }
  const follow = (url: string, more = {}) =>
    call("POST", "/youtube/follows", { url, ...more });
  const follows = async () =>
    (await call("GET", "/youtube/follows")).body.follows;
  const queue = async () =>
    (await call("GET", "/youtube/downloads")).body.downloads;
  const shown = async () =>
    (await call("GET", "/youtube/channels")).body.channels;
  /** The videos there, by season: "1:ab 2:c". */
  async function filed(show = 0) {
    const { body } = await call(
      "GET",
      `/youtube/channels/${(await shown())[show].id}`,
    );
    return body.seasons
      .map(
        (s: { number: number; videos: { title: string }[] }) =>
          `${s.number}:${s.videos.map((v) => v.title.slice(-1)).join("")}`,
      )
      .join(" ");
  }

  beforeEach(async () => {
    inChannel = "cba";
    inList = "ab";
    membersOnly = broken = notForKids = "";
    refuses = silent = pageRefused = false;
    pages = [];
    inPause = () => {};
    free = 2 ** 39;
    asked = [];
    await start();
    call = await server.admin();
  });
  afterEach(async () => {
    setSystemTime();
    await server.stop();
  });

  test("a follow brings nothing that is there, and a new video once, after 6 hours", async () => {
    const made = await follow(channelLink);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      kind: "channel",
      youtube_id: channelId,
      title: "Test Kids",
      error: "",
      waiting: 0,
    });
    // The show is there from the start, so that it has its page.
    expect(existsSync(join(shows, "Test Kids (YouTube)", "tvshow.nfo"))).toBe(
      true,
    );
    expect(await shown()).toMatchObject([
      { id: made.body.channel_id, videos: 0 },
    ]);
    await day();
    expect(await queue()).toEqual([]);

    inChannel = "edcba";
    await after(12.6);
    expect(await follows()).toMatchObject([{ waiting: 2 }]);
    await after(5);
    expect(await queue()).toEqual([]);
    await after(1.1);
    expect(await queue()).toMatchObject([
      {
        title: "Test Kids",
        status: "done",
        total: 2,
        done: 2,
        channel_id: made.body.channel_id,
        url: `https://www.youtube.com/channel/${channelId}/videos`,
      },
    ]);
    // Oldest first.
    expect(await filed()).toBe("1:de");
    await day();
    expect(await queue()).toHaveLength(1);
    expect(asked.filter((a) => a === "d")).toHaveLength(1);
  });

  test("a list is looked at twice a day", async () => {
    await follow(channelLink);
    asked = [];
    for (let hour = 0; hour < 50; hour++) await after(1);
    expect(asked).toEqual(["channel", "channel", "channel"]);
  });

  test("what is there now comes too when asked for", async () => {
    await follow(channelLink, { existing: true });
    await follow(listLink, { existing: true, show: "Bedtime" });
    await server.app.jobs.pass("youtube");
    expect(await queue()).toMatchObject([
      { status: "done", title: "Stories", total: 2 },
      { status: "done", total: 3 },
    ]);
    expect((await shown()).map((c: { title: string }) => c.title)).toEqual([
      "Bedtime",
      "Test Kids",
    ]);
    expect(await filed(1)).toBe("1:abc");
  });

  test("a playlist's new videos go into its season of the show chosen, old ones put into it too", async () => {
    await follow(listLink, { show: "Bedtime" });
    inList = "axb";
    await day();
    expect(await filed()).toBe("2:x");
    const page = await call(
      "GET",
      `/youtube/channels/${(await shown())[0].id}`,
    );
    expect(page.body.seasons).toMatchObject([{ playlist_id: "PLstories" }]);
    expect(await shown()).toMatchObject([{ title: "Bedtime" }]);
    // A download by hand goes there too.
    const { body } = await call(
      "GET",
      `/youtube/lookup?url=${encodeURIComponent(listLink)}`,
    );
    expect(body).toEqual({ show: "Bedtime" });
  });

  test("an old video that moves up into a channel's list is not new", async () => {
    await follow(channelLink);
    inChannel = "dcazy";
    await day();
    expect(await filed()).toBe("1:d");
    // Nor at the next look.
    await day();
    expect(await filed()).toBe("1:d");
  });

  test("a video deleted in Kestrel stays away, also from a follow that has not seen it", async () => {
    await follow(channelLink);
    inChannel = "dcba";
    await day();
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${id("e")}`,
    });
    await server.app.jobs.pass("youtube");
    expect(await filed()).toBe("1:de");
    // The newest first, which stands for the show.
    for (let i = 0; i < 2; i++)
      await call(
        "DELETE",
        `/youtube/videos/${(await shown())[0].cover_video_id}`,
      );
    expect(await filed()).toBe("");
    inChannel = "fedcba";
    await day();
    await day();
    expect(await filed()).toBe("1:f");
    // Nor does a follow that begins later bring it.
    await follow(listLink);
    inList = "abd";
    await day();
    expect(await filed()).toBe("1:f");
  });

  test("a deleted old video does not make its neighbours new", async () => {
    await follow(channelLink);
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${id("y")}`,
    });
    await server.app.jobs.pass("youtube");
    await call(
      "DELETE",
      `/youtube/videos/${(await shown())[0].cover_video_id}`,
    );
    inChannel = "dcbazyx";
    await day();
    expect(await filed()).toBe("1:d");
  });

  test("a members-only video comes once it is public", async () => {
    inChannel = "dcba";
    membersOnly = "d";
    await follow(channelLink);
    await day();
    expect(await queue()).toEqual([]);
    membersOnly = "";
    await day();
    expect(await filed()).toBe("1:d");
  });

  test("so does the oldest one of the list, which was there from the start", async () => {
    membersOnly = "a";
    await follow(channelLink);
    await day();
    membersOnly = "";
    await day();
    expect(await filed()).toBe("1:a");
  });

  test("so does one that moved up into the list", async () => {
    await follow(channelLink);
    inChannel = "cbz";
    membersOnly = "z";
    await day();
    membersOnly = "";
    await day();
    expect(await filed()).toBe("1:z");
  });

  test("a video in a followed playlist and channel goes to the playlist's season", async () => {
    await follow(channelLink);
    await follow(listLink);
    inChannel = "edcba";
    inList = "abd";
    await day();
    expect(await filed()).toBe("1:e 2:d");
    expect(await queue()).toHaveLength(2);
    expect(await follows()).toMatchObject([{ waiting: 0 }, { waiting: 0 }]);
  });

  test("a playlist whose check came late is still looked at before its channel", async () => {
    await follow(channelLink);
    await follow(listLink);
    const { playlist } = ytdlp;
    ytdlp.playlist = async () => {
      throw new Error("Connection timed out");
    };
    await after(13);
    ytdlp.playlist = playlist;
    await after(1.1);
    expect((await follows())[0].error).toBe("");
    inChannel = "dcba";
    inList = "abd";
    // The channel is due, the playlist about an hour later.
    await after(11.6);
    const [first, second] = await follows();
    expect(first.next_check_at).toBe(second.next_check_at);
    for (let i = 0; i < 3; i++) await after(4);
    expect(await filed()).toBe("2:d");
  });

  test("a video that fails is tried three times, one per check", async () => {
    await follow(channelLink);
    inChannel = "edcba";
    broken = "d";
    for (let i = 0; i < 4; i++) await day();
    expect(asked.filter((a) => a === "d")).toHaveLength(3);
    expect(await follows()).toMatchObject([{ waiting: 0, failed: 1 }]);
    expect(await filed()).toBe("1:e");
    // Once it is there after all, nothing is missing.
    broken = "";
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${id("d")}`,
    });
    await server.app.jobs.pass("youtube");
    expect(await follows()).toMatchObject([{ failed: 0 }]);
  });

  test("a show that is rated for kids by itself takes only videos made for them", async () => {
    await follow(channelLink, { existing: true });
    await server.app.jobs.pass("youtube");
    expect(await shown()).toMatchObject([{ rating: "TV-Y" }]);
    inChannel = "edcba";
    notForKids = "d";
    await day();
    expect(await filed()).toBe("1:abce");
    expect(await follows()).toMatchObject([{ waiting: 0, skipped: 1 }]);
    expect(await shown()).toMatchObject([{ rating: "TV-Y" }]);
    // YouTube is not asked about it a second time, which could fail.
    inChannel = "hedcba";
    const { download } = ytdlp;
    ytdlp.download = async (...args) => {
      silent = true;
      return download(...args);
    };
    await day().finally(() => (ytdlp.download = download));
    silent = false;
    expect(await shown()).toMatchObject([{ rating: "TV-Y", videos: 5 }]);
    // While YouTube cannot be asked, a video waits.
    inChannel = "fhedcba";
    silent = true;
    await day();
    expect(await follows()).toMatchObject([{ waiting: 1, skipped: 1 }]);
    silent = false;
    await after(2);
    expect(await filed()).toBe("1:abcehf");
    // A rating that was chosen stays whatever comes.
    await call("PUT", `/youtube/channels/${(await shown())[0].id}/rating`, {
      rating: "TV-G",
    });
    inChannel = "gfhedcba";
    notForKids = "g";
    await day();
    expect(await filed()).toBe("1:abcehfg");
  });

  test("a kids' show whose own videos are still to be asked about takes nothing yet", async () => {
    silent = true;
    await follow(channelLink, { existing: true });
    await server.app.jobs.pass("youtube");
    silent = false;
    inChannel = "dcba";
    notForKids = "d";
    await day();
    expect(await follows()).toMatchObject([{ waiting: 1 }]);
    await server.app.jobs.pass("youtube-details");
    await after(2);
    expect(await follows()).toMatchObject([{ waiting: 0, skipped: 1 }]);
    expect(await shown()).toMatchObject([{ rating: "TV-Y", videos: 3 }]);
  });

  test("YouTube refusing a check holds all follows longer each time, also over a restart", async () => {
    await follow(channelLink);
    await follow(listLink);
    refuses = true;
    asked = [];
    await after(13);
    // The other list is not tried.
    expect(asked).toEqual(["playlist"]);
    const wait = async () => {
      const [a, b] = await follows();
      expect(a.error).toContain("YouTube refuses");
      expect(b.next_check_at).toBe(a.next_check_at);
      return Math.round((Date.parse(a.next_check_at) - Date.now()) / 60_000);
    };
    const waits = [await wait()];
    for (let i = 0; i < 6; i++) {
      await after(waits.at(-1)! / 60 - 0.02);
      expect(asked).toHaveLength(i + 1);
      await after(0.05);
      waits.push(await wait());
    }
    expect(waits).toEqual([5, 15, 60, 720, 1440, 2880, 2880]);
    const log = server.store.db
      .query("SELECT 1 FROM events WHERE kind = 'youtube_failed'")
      .all();
    expect(log).toHaveLength(1);

    const { dir, app, store } = server;
    await app.stop();
    store.close();
    asked = [];
    await start(dir);
    await server.app.jobs.pass("youtube-follow");
    expect(asked).toEqual([]);
    refuses = false;
    await after(49);
    expect(asked).toEqual(["playlist", "channel"]);
  });

  test("a refused follow neither holds up nor fails what was asked for by hand", async () => {
    await follow(channelLink);
    inChannel = "edcba";
    await after(13);
    refuses = true;
    await after(7);
    expect(await queue()).toMatchObject([{ status: "queued", done: 0 }]);
    expect((await queue())[0].next_try_at).not.toBeNull();
    const byHand = (v: string) =>
      call("POST", "/youtube/downloads", { url: `https://youtu.be/${id(v)}` });
    // It is asked for at once, and YouTube answering ends the follows' wait.
    refuses = false;
    expect((await byHand("x")).body.next_try_at).toBeNull();
    await server.app.jobs.pass("youtube");
    expect(await queue()).toMatchObject([
      { status: "done" },
      { status: "done", done: 2 },
    ]);
    expect(await filed()).toBe("1:xde");

    // What by hand gives up on, a follow waits out.
    inChannel = "fedcba";
    await after(13);
    refuses = true;
    await after(7);
    await byHand("y");
    for (const hours of [0, 0.1, 0.3, 1.1]) await after(hours);
    const [hand, followed] = await queue();
    expect(hand).toMatchObject({ status: "failed" });
    expect(followed).toMatchObject({ status: "queued" });
    const hours = Date.parse(followed.next_try_at) - Date.now();
    expect(Math.round(hours / 3_600_000)).toBe(12);
    refuses = false;
    await after(12.1);
    expect(await filed()).toBe("1:xdef");
  });

  test("what is asked for by hand goes before the rest of a follow's download", async () => {
    await follow(channelLink);
    inChannel = "fedcba";
    await after(13);
    const download = ytdlp.download;
    ytdlp.download = async (...args) => {
      if (args[0] === id("d"))
        await call("POST", "/youtube/downloads", {
          url: `https://youtu.be/${id("x")}`,
        });
      return download(...args);
    };
    await after(7).finally(() => (ytdlp.download = download));
    expect(await filed()).toBe("1:dxef");
    expect(await queue()).toMatchObject([
      { total: 1, done: 1 },
      { status: "done", total: 3, done: 3 },
    ]);
  });

  test("a disk that fills up stops a download that was queued before", async () => {
    await follow(channelLink);
    inChannel = "edcba";
    await after(13);
    refuses = true;
    await after(7);
    refuses = false;
    free = 2 ** 30;
    await after(0.2);
    expect(await queue()).toEqual([]);
    expect(await follows()).toMatchObject([{ waiting: 2 }]);
    free = 2 ** 39;
    const { download } = ytdlp;
    ytdlp.download = async (...args) => {
      free = 2 ** 30;
      return download(...args);
    };
    await after(1).finally(() => (ytdlp.download = download));
    expect(await queue()).toMatchObject([{ status: "done", total: 1 }]);
    free = 2 ** 39;
    await after(1);
    expect(await filed()).toBe("1:de");
  });

  test("a refusal while a video downloads holds the next one, whatever becomes of it", async () => {
    await follow(channelLink);
    inChannel = "edcba";
    await after(13);
    const { download } = ytdlp;
    ytdlp.download = async (...args) => {
      // The list is looked at, and refused, while the video is on its way.
      server.store.db.run("UPDATE youtube_follows SET next_check_at = 0");
      refuses = true;
      await server.app.jobs.pass("youtube-follow");
      refuses = false;
      return download(...args);
    };
    await after(7).finally(() => (ytdlp.download = download));
    expect(await filed()).toBe("1:d");
    expect(await queue()).toMatchObject([{ status: "queued", done: 1 }]);
    expect((await queue())[0].next_try_at).not.toBeNull();
    // A list by hand that brings no video does not end the wait.
    await call("POST", "/youtube/downloads", {
      url: `https://youtu.be/${id("d")}`,
    });
    await server.app.jobs.pass("youtube");
    expect((await queue())[1]).toMatchObject({ status: "queued" });
    await after(0.2);
    expect(await filed()).toBe("1:de");
  });

  test("two refusals at the same time are one wait", async () => {
    await follow(channelLink);
    inChannel = "dcba";
    await after(13);
    const { download } = ytdlp;
    ytdlp.download = async (...args) => {
      server.store.db.run("UPDATE youtube_follows SET next_check_at = 0");
      refuses = true;
      await server.app.jobs.pass("youtube-follow");
      return download(...args);
    };
    await after(7).finally(() => (ytdlp.download = download));
    const [{ next_try_at }] = await queue();
    expect(Date.parse(next_try_at) - Date.now()).toBeLessThanOrEqual(300_000);
  });

  test("a refusal by hand in a follow's wait neither ends nor lengthens it", async () => {
    await follow(channelLink);
    const wait = () =>
      server.store.db
        .query<{ value: string }, []>(
          "SELECT value FROM settings WHERE key = 'youtube_follow_wait'",
        )
        .get()!.value;
    const until = Date.now() + 12 * 3_600_000;
    server.store.db.run(
      "INSERT INTO settings (key, value) VALUES ('youtube_follow_wait', ?)",
      [JSON.stringify({ count: 4, until, reason: "No" })],
    );
    const before = wait();
    const byHand = (v: string) =>
      call("POST", "/youtube/downloads", { url: `https://youtu.be/${id(v)}` });
    // The video comes, and its watch page is refused.
    pageRefused = true;
    await byHand("x");
    await server.app.jobs.pass("youtube");
    expect(await filed()).toBe("1:x");
    expect(wait()).toBe(before);
    refuses = true;
    await byHand("y");
    for (const hours of [0, 0.1, 0.3, 1.1]) await after(hours);
    expect((await queue())[0]).toMatchObject({ status: "failed" });
    expect(wait()).toBe(before);
  });

  test("what changes in the pause before a video counts for it", async () => {
    await follow(channelLink);
    inChannel = "edcba";
    await after(13);
    inPause = async () => {
      inPause = () => {};
      server.store.db.run("UPDATE youtube_follows SET next_check_at = 0");
      refuses = true;
      await server.app.jobs.pass("youtube-follow");
      refuses = false;
      pages = [];
    };
    await after(7);
    expect(await filed()).toBe("1:d");
    expect(pages).toEqual([]);
    expect(await queue()).toMatchObject([{ status: "queued", done: 1 }]);
    await after(0.2);
    expect(await filed()).toBe("1:de");

    inChannel = "gfedcba";
    await after(13);
    inPause = () => void (free = 2 ** 30);
    await after(7);
    expect(await filed()).toBe("1:def");
    expect(await follows()).toMatchObject([{ waiting: 1 }]);
  });

  test("the first video of a show can make it a kids' show for the next one", async () => {
    await follow(channelLink);
    inChannel = "fedcba";
    notForKids = "e";
    await day();
    expect(await filed()).toBe("1:df");
    expect(await follows()).toMatchObject([{ waiting: 0, skipped: 1 }]);
    expect(await shown()).toMatchObject([{ rating: "TV-Y" }]);
  });

  test("a refused watch page holds all follows", async () => {
    // A playlist goes first, and its show is for kids.
    await follow(listLink, { existing: true });
    await server.app.jobs.pass("youtube");
    await follow(channelLink, { show: "Bedtime" });
    inList = "abx";
    inChannel = "dcba";
    await after(13);
    pageRefused = true;
    pages = [];
    await after(7);
    expect(pages).toHaveLength(1);
    expect(await queue()).toHaveLength(1);
    expect((await follows())[0].error).toContain("YouTube refuses");
  });

  test("a check that ends after its follow did changes no other one", async () => {
    const { body } = await follow(channelLink);
    inChannel = "dcba";
    const { channel } = ytdlp;
    ytdlp.channel = async (...args) => {
      await call("DELETE", `/youtube/follows/${body.id}`);
      await follow(listLink);
      return channel(...args);
    };
    await after(13).finally(() => (ytdlp.channel = channel));
    expect(await follows()).toMatchObject([{ title: "Stories", waiting: 0 }]);
  });

  test("a playlist may hold a video twice", async () => {
    inList = "aab";
    expect((await follow(listLink)).status).toBe(201);
    inList = "aabxxy";
    await day();
    expect(await filed()).toBe("2:xy");
  });

  test("follows wait while the disk is nearly full", async () => {
    await follow(channelLink);
    inChannel = "dcba";
    free = 2 ** 30;
    await day();
    expect(await queue()).toEqual([]);
    expect((await follows())[0]).toMatchObject({ waiting: 1 });
    expect((await follows())[0].error).toContain("are free in");
    free = 2 ** 39;
    await after(1);
    expect(await filed()).toBe("1:d");
    expect((await follows())[0].error).toBe("");
  });

  test("a follow's download that is stopped does not come back", async () => {
    await follow(channelLink);
    inChannel = "dcba";
    await after(13);
    refuses = true;
    await after(7);
    await call("DELETE", `/youtube/downloads/${(await queue())[0].id}`);
    refuses = false;
    await day();
    expect(await queue()).toEqual([]);
  });

  test("unfollowing stops its download, and keeps the videos and what was asked for by hand", async () => {
    const { body } = await follow(channelLink);
    inChannel = "dcba";
    await day();
    inChannel = "edcba";
    await after(13);
    refuses = true;
    await after(7);
    await call("POST", "/youtube/downloads", { url: channelLink });
    expect(await queue()).toHaveLength(3);
    expect((await call("DELETE", `/youtube/follows/${body.id}`)).status).toBe(
      204,
    );
    expect(await follows()).toEqual([]);
    expect(await queue()).toMatchObject([
      { status: "queued" },
      { status: "done" },
    ]);
    expect(await filed()).toBe("1:d");
    expect((await call("DELETE", `/youtube/follows/${body.id}`)).status).toBe(
      404,
    );
  });

  test("a follow stays with its show when that is renamed, and ends when it is deleted", async () => {
    const { body } = await follow(channelLink);
    const show = `/youtube/channels/${body.channel_id}`;
    expect(
      (await call("PUT", `${show}/title`, { title: "Night" })).status,
    ).toBe(200);
    inChannel = "dcba";
    await day();
    expect(readdirSync(shows)).toEqual(["Night (YouTube)"]);
    expect(await filed()).toBe("1:d");
    inChannel = "edcba";
    await after(13);
    refuses = true;
    await after(7);
    expect((await queue())[0]).toMatchObject({ status: "queued" });
    expect((await call("DELETE", show)).status).toBe(204);
    expect(await follows()).toEqual([]);
    // Without its follow it would fetch the whole channel.
    expect(await queue()).toMatchObject([{ status: "done" }]);
  });

  test("a list that cannot be had says why, and is looked at again", async () => {
    await follow(channelLink);
    const { channel } = ytdlp;
    ytdlp.channel = async () => {
      throw new Error("This channel does not exist");
    };
    await after(13);
    ytdlp.channel = channel;
    expect((await follows())[0].error).toBe("This channel does not exist");
    inChannel = "dcba";
    await day();
    expect((await follows())[0].error).toBe("");
    expect(await filed()).toBe("1:d");
  });

  test("a video link is not followed, nor the same channel twice", async () => {
    expect((await follow(`https://youtu.be/${id("a")}`)).status).toBe(422);
    expect((await follow("https://example.com/@a")).status).toBe(422);
    await follow(channelLink);
    expect((await follow(channelLink)).status).toBe(409);
    refuses = true;
    expect((await follow(listLink)).status).toBe(502);
    expect(await follows()).toHaveLength(1);
  });
});
