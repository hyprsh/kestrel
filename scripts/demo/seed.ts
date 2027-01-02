// Seeds a fresh Kestrel for the demo. demo.sh start runs it; run it by hand only on a fresh instance.
//
//   bun seed.ts --kestrel URL --db <config>/kestrel.db --media DIR --fake URL --covers DIR
//
// Through the API: the account demo / demo-password-123, English and US, Root folders <media>/movies,
// <media>/movies-family, <media>/tv and <media>/music, the fake indexer, SABnzbd and Plex, HD as the Version default, setup completed, then
// Paddington (HD) and Breaking Bad (HD and 4K), and without files Paddington 2, Paddington in Peru, El Camino and Better
// Call Saul. Four invented Albums: one filed, one downloading, one whose Import waits for a
// person, and one with nothing. Two invented YouTube shows: one that follows its channel and one of its two
// playlists, and one followed just now, with no video yet.
//
// Straight into SQLite, since Imports would need real downloads: the files of both, as empty files on disk, each with its
// parse and a probe (English audio, Paddington's German too), so the file popover shows its video codec, HDR, audio
// format, group, Score and Custom Formats. Paddington has its 1080p BluRay. Breaking Bad has Seasons 1-4 in HD (S02E12-E13
// is one double-episode file) and in 4K, Season 5 half in HD and a quarter in 4K, and one Special. Then the HD and 4K
// Profiles get a cutoff, an Upgrade-until Score and size limits (HD: WEB-DL 1080p for Series and BluRay 1080p for Movies,
// up to Score 1,700, 0.2 - 10 GB per episode; 4K: WEB-DL 2160p, up to 2,200, 0.5 - 8 GB per episode, taking BluRay and
// Remux 2160p too, so the fake's 182 GB Remux season pack is over the limit), which re-scores the files, and a custom "HD,
// small files" Profile that nothing uses is made. The dates around today (Upcoming's window) are set the same way, as are
// the Grabs: an imported one a day or two old for Paddington and two Breaking Bad episodes, so Recently added has rows, 64
// older ones so Activity has a history longer than a page, about 70 more over the last 30 days with their download times,
// and searches per indexer, so the Stats screen has data. Sam and Jo ask for a few Titles too, with dates moved
// back, so Requests has several requesters.
//
// Then, through the API again: with the fake indexer's releases on for a moment, a manual search and a Grab of Paddington
// in Peru, which the fake SABnzbd holds at 40 % (Downloading now); with them off again, Requests from Ellie through Plex.
// Paddington 2 is Wanted and Long Missing.
//
// For the Log, straight into SQLite: about a week of events, so its strip, day headings and folds have something to show,
// with failed Grabs, a rejected and a stalled Import, two outages and an Original Offer among them.
import { Database } from "bun:sqlite";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { getSearchStatus } from "../../server/src/api/contract/acquire.ts";
import type { Reply } from "../../server/src/api/contract/route.ts";
import { parse, type Kind } from "../../server/src/release/index.ts";
import { type Call, grabBluRay } from "./grab.ts";
import { DAY, dayFrom, GB, HOUR, options, random } from "./lib.ts";

const args = options("kestrel", "db", "media", "fake", "covers");
const [BASE, ROOT, FAKE] = [args.kestrel, args.media, args.fake].map((a) =>
  a.replace(/\/$/, ""),
) as [string, string, string];
const INDEXER = "Demo Indexer";
const rnd = random(7);
const now = Date.now();

let cookie = "";
const call: Call = async <T>(method: string, path: string, body?: unknown) => {
  const response = await fetch(`${BASE}/api/v2${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Origin: BASE,
      Cookie: cookie,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = response.headers.getSetCookie()[0];
  if (set) cookie = set.split(";")[0]!;
  const text = await response.text();
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
};

function open() {
  const db = new Database(args.db, { strict: true });
  db.run("PRAGMA busy_timeout = 60000");
  db.run("PRAGMA foreign_keys = ON");
  const all = <T>(sql: string, ...values: (string | number | null)[]) =>
    db.query<T, (string | number | null)[]>(sql).all(...values);
  const one = <T>(sql: string, ...values: (string | number | null)[]) =>
    all<T>(sql, ...values)[0]!;
  const run = (sql: string, ...values: (string | number | null)[]) =>
    Number(db.query(sql).run(...values).lastInsertRowid);
  return { db, all, one, run };
}

for (const dir of ["movies", "movies-family", "tv", "music"])
  mkdirSync(`${ROOT}/${dir}`, { recursive: true });

await call("POST", "/setup/account", {
  username: "demo",
  password: "demo-password-123",
});
await call("PATCH", "/settings/language-region", {
  primary_language: "en",
  release_date_country: "US",
});
await call("PATCH", "/settings/root-folders", {
  movies: [`${ROOT}/movies`, `${ROOT}/movies-family`],
  series: [`${ROOT}/tv`],
  music: [`${ROOT}/music`],
});
await call("PATCH", "/settings/updates", { check_github_updates: false });
await call("POST", "/plugin-instances", {
  plugin_id: "newznab",
  name: INDEXER,
  config: { url: `${FAKE}/nzb`, api_key: "demo-key" },
});
await call("POST", "/plugin-instances", {
  plugin_id: "sabnzbd",
  name: "SABnzbd",
  config: {
    url: `${FAKE}/sab`,
    api_key: "demo-key",
    movie_category: "movies",
    tv_category: "tv",
    music_category: "music",
  },
});
await call("POST", "/plugin-instances", {
  plugin_id: "plex",
  name: "Plex",
  config: { url: `${FAKE}/plex`, token: "demo-owner-token" },
});
// The other indexers of the statistics, switched off so that they are never asked.
for (const name of ["NZBgeek", "DrunkenSlug", "altHUB", "NZBPlanet"]) {
  await call("POST", "/plugin-instances", {
    plugin_id: "newznab",
    name,
    enabled: false,
    config: { url: `${FAKE}/nzb`, api_key: "demo-key" },
  });
}
await call("PATCH", "/settings/version-defaults", {
  movie: { hd: "hd-primary", uhd: null },
  series: { hd: "hd-primary", uhd: null },
});
await call("POST", "/setup/complete");

type Added = { id: number };
const add = (body: Record<string, unknown>) =>
  call<Added>("POST", "/titles", body);
const paddington = (
  await add({
    kind: "movie",
    tmdb_id: 116149,
    versions: { hd: "hd-primary" },
    root_folder: `${ROOT}/movies`,
  })
).id;
const breakingBad = (
  await add({
    kind: "series",
    tmdb_id: 1396,
    series_monitor: "all",
    versions: { hd: "hd-primary", uhd: "4k-primary" },
  })
).id;
// Without files, for Upcoming: two Paddington films, El Camino and a Series that has not started.
const film = async (tmdb_id: number) =>
  (
    await add({
      kind: "movie",
      tmdb_id,
      versions: { hd: "hd-primary" },
      root_folder: `${ROOT}/movies`,
    })
  ).id;
const paddington2 = await film(346648);
const peru = await film(516729);
const elCamino = await film(559969);
const saul = (
  await add({
    kind: "series",
    tmdb_id: 60059,
    series_monitor: "none",
    versions: { hd: "hd-primary" },
  })
).id;

// Four of the fake's five albums, so that the command menu has one to add. --covers holds the covers posters.mjs drew.
const covers = `${dirname(args.db)}/cache/covers`;
mkdirSync(covers, { recursive: true });
const albums: Record<number, number> = {};
for (const n of [3, 4, 2, 1]) {
  const mbid = `a1b0c000-0000-4000-8000-00000000000${n}`;
  const { id } = await call<Added>("POST", "/music/albums", { mbid });
  // Until the next search is some hours away, or Kestrel would grab them all.
  await call("PATCH", `/music/albums/${id}`, { monitored: false });
  albums[n] = id;
  copyFileSync(`${args.covers}/album-${mbid}.jpg`, `${covers}/${id}.jpg`);
}

/** Waits out the searches that adding and asking start in the background, so that they do not overwrite what is seeded. */
async function searchesDone() {
  const deadline = Date.now() + 180_000;
  for (let quiet = 0; quiet < 5;) {
    if (Date.now() > deadline) throw new Error("the searches did not finish");
    await Bun.sleep(1000);
    const status = await call<Reply<typeof getSearchStatus>>(
      "GET",
      "/search/status",
    );
    quiet = status.pass === null && status.due.versions === 0 ? quiet + 1 : 0;
  }
}
await searchesDone();

let { db, all, one, run } = open();
const versions = new Map(
  all<{ id: number; title_id: number; resolution: string }>(
    "SELECT id, title_id, resolution FROM versions",
  ).map((v) => [`${v.title_id} ${v.resolution}`, v.id]),
);
const version = (title: number, resolution: "hd" | "uhd" = "hd") =>
  versions.get(`${title} ${resolution}`)!;
const episodes = new Map(
  all<{ id: number; season: number; number: number }>(
    "SELECT id, season, number FROM episodes WHERE title_id = ?",
    breakingBad,
  ).map((e) => [`${e.season} ${e.number}`, e.id]),
);
const episode = (season: number, number: number) =>
  episodes.get(`${season} ${number}`)!;

interface SeedFile {
  versionId: number;
  path: string;
  size: number;
  release: string;
  score: number;
  episodes: number[];
  kind: Kind;
}
const files: SeedFile[] = [];
const movieFolder = "Paddington (2014) {tmdb-116149}";
run("UPDATE titles SET folder = ? WHERE id = ?", movieFolder, paddington);
files.push({
  versionId: version(paddington),
  path: `${ROOT}/movies/${movieFolder}/${movieFolder} - [HD][Bluray-1080p][x264]-DON.mkv`,
  size: 8 * GB,
  release: "Paddington.2014.1080p.BluRay.DTS.5.1.x264-DON",
  score: 1850,
  episodes: [],
  kind: "movie",
});
const seriesFolder = "Breaking Bad (2008) {tvdb-81189}";
run("UPDATE titles SET folder = ? WHERE id = ?", seriesFolder, breakingBad);

const two = (n: number) => String(n).padStart(2, "0");

function episodeFile(
  resolution: "hd" | "uhd",
  season: number,
  numbers: number[],
  release: string,
  quality: string,
  size: number,
  score: number,
) {
  const code = `S${two(season)}${numbers.map((n) => `E${two(n)}`).join("")}`;
  const inPath = `S${two(season)}E${two(numbers[0]!)}${numbers.length > 1 ? `-E${two(numbers.at(-1)!)}` : ""}`;
  const tag =
    resolution === "hd"
      ? `[HD][${quality}][x264]`
      : `[4K][${quality}][HDR10][h265]`;
  files.push({
    versionId: version(breakingBad, resolution),
    path: `${ROOT}/tv/${seriesFolder}/${season === 0 ? "Specials" : `Season ${two(season)}`}/Breaking Bad (2008) - ${inPath} - ${tag}-${release.slice(release.lastIndexOf("-") + 1)}.mkv`,
    size,
    release: release.replace("{code}", code),
    score,
    episodes: numbers.map((n) => episode(season, n)),
    kind: "series",
  });
}

const counts: Record<number, number> = { 1: 7, 2: 13, 3: 13, 4: 13, 5: 16 };
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
for (const season of range(1, 4)) {
  for (let n = 1; n <= counts[season]!;) {
    const numbers = season === 2 && n === 12 ? [n, n + 1] : [n];
    episodeFile(
      "hd",
      season,
      numbers,
      "Breaking.Bad.{code}.1080p.BluRay.x264-ROVERS",
      "Bluray-1080p",
      2_400_000_000 * numbers.length,
      1850,
    );
    n += numbers.length;
  }
  for (const n of range(1, counts[season]!))
    episodeFile(
      "uhd",
      season,
      [n],
      "Breaking.Bad.{code}.2160p.WEB-DL.DDP5.1.HDR.H.265-NTb",
      "WEBDL-2160p",
      6_800_000_000,
      2400,
    );
}
for (const n of range(1, 8)) {
  const web = n < 6;
  episodeFile(
    "hd",
    5,
    [n],
    web
      ? "Breaking.Bad.{code}.1080p.WEB-DL.DD5.1.H.264-NTb"
      : "Breaking.Bad.{code}.1080p.WEBRip.DD5.1.x264-NTb",
    web ? "WEBDL-1080p" : "WEBRip-1080p",
    1_700_000_000,
    1600,
  );
}
for (const n of range(1, 4))
  episodeFile(
    "uhd",
    5,
    [n],
    "Breaking.Bad.{code}.2160p.WEB-DL.DDP5.1.HDR.H.265-NTb",
    "WEBDL-2160p",
    6_800_000_000,
    2400,
  );
episodeFile(
  "hd",
  0,
  [1],
  "Breaking.Bad.{code}.Minisode.1080p.WEB-DL.AAC2.0.H.264-BTN",
  "WEBDL-1080p",
  180_000_000,
  900,
);

/** The probe Imports store: frame size by resolution, and the codecs, HDR and audio the release name says. */
function probeOf({ release, size, kind }: SeedFile) {
  const uhd = release.includes("2160p");
  const [codec, channels] = release.includes("DDP")
    ? ["eac3", 6]
    : release.includes("DTS")
      ? ["dts", 6]
      : release.includes("AAC")
        ? ["aac", 2]
        : ["ac3", 6];
  const audio = [
    {
      codec,
      channels,
      profile: codec === "dts" ? "DTS" : "",
      language: "eng",
      default: true,
    },
  ];
  if (kind === "movie")
    audio.push({
      codec: "ac3",
      channels: 6,
      profile: "",
      language: "deu",
      default: false,
    });
  return {
    size,
    durationMs: 50 * 60_000,
    hasVideo: true,
    width: uhd ? 3840 : 1920,
    height: uhd ? 2160 : 1080,
    videoCodec: uhd ? "hevc" : "h264",
    hdr: release.includes("HDR") ? "HDR10" : "",
    audio,
  };
}

const fileIds: number[] = [];
for (const file of files) {
  const parsed = parse(file.release, file.kind);
  const id = run(
    "INSERT INTO files (version_id, path, size, release_name, parsed_release, probe, score, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    file.versionId,
    file.path,
    file.size,
    file.release,
    parsed && JSON.stringify(parsed),
    JSON.stringify(probeOf(file)),
    file.score,
    now - 60 * DAY,
  );
  fileIds.push(id);
  for (const e of file.episodes)
    run(
      "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
      id,
      file.versionId,
      e,
    );
  mkdirSync(dirname(file.path), { recursive: true });
  writeFileSync(file.path, "");
}

// Upcoming looks at a few weeks around today, so the dates are moved there: Breaking Bad's fifth season airs again (some of
// it imported, some Wanted, a long gap, a group and the finale), Better Call Saul starts in three days with five episodes
// still undated, and the films get dates in every state. The Versions were "added" months ago, so one Wanted since a
// release counts from the release.
run("UPDATE versions SET added_at = ?", now - 300 * DAY);
run(
  "UPDATE titles SET network = 'AMC', tvdb_status = 'ended', air_time = '21:00', air_timezone = 'America/New_York' WHERE id = ?",
  breakingBad,
);
for (const [n, days] of [
  -13, -12, -11, -10, -7, -7, -5, -4, -2, -1, 0, 7, 7, 7, 7, 14,
].entries())
  run(
    "UPDATE episodes SET air_date = ? WHERE id = ?",
    dayFrom(days),
    episode(5, n + 1),
  );
run(
  "UPDATE episodes SET air_date = ?, monitored = 1 WHERE id = ?",
  dayFrom(2),
  episode(0, 1),
);
run(
  "UPDATE episodes SET overview = ? WHERE id = ?",
  "Walt and Jesse are out of ideas, and out of time.",
  episode(5, 10),
);
run(
  "UPDATE episodes SET overview = ? WHERE id = ?",
  "Everything Walter White built comes to an end.",
  episode(5, 16),
);
run(
  "UPDATE titles SET network = 'AMC', air_time = '22:00', air_timezone = 'America/New_York' WHERE id = ?",
  saul,
);
run(
  "UPDATE episodes SET air_date = NULL, monitored = 0 WHERE title_id = ?",
  saul,
);
for (const [n, days] of [3, 3, 10, 17, 24].entries())
  run(
    "UPDATE episodes SET air_date = ?, monitored = 1 WHERE title_id = ? AND season = 1 AND number = ?",
    dayFrom(days),
    saul,
    n + 1,
  );
run(
  "UPDATE episodes SET monitored = 1 WHERE title_id = ? AND season = 1 AND number BETWEEN 6 AND 10",
  saul,
);

/** US only: type 3 theatrical, 4 digital, 5 physical. */
function releaseDates(title: number, dates: Record<number, number>) {
  run("DELETE FROM title_release_dates WHERE title_id = ?", title);
  for (const [type, days] of Object.entries(dates))
    run(
      "INSERT INTO title_release_dates (title_id, country, type, date, certification) VALUES (?, ?, ?, ?, ?)",
      title,
      "US",
      Number(type),
      dayFrom(days),
      "PG",
    );
}
releaseDates(paddington, { 3: -40, 4: -9, 5: 12 }); // imported
releaseDates(paddington2, { 3: -150, 4: -100, 5: -10 }); // Wanted since its digital release, long ago
releaseDates(peru, { 3: -30, 4: -4, 5: 30 }); // out for four days, Blu-ray still to come
releaseDates(elCamino, {}); // nothing announced

const indexerIds = new Map(
  all<{ id: number; name: string }>(
    "SELECT id, name FROM plugin_instances",
  ).map((i) => [i.name, i.id]),
);
const sab = one<{ id: number }>(
  "SELECT id FROM plugin_instances WHERE name = 'SABnzbd'",
).id;
let jobs = 0;

interface SeedGrab {
  title: number;
  version: number;
  name: string;
  size: number;
  at: number;
  state: "imported" | "failed" | "importing";
  score?: number;
  indexer?: string;
  failure?: string;
  upgrade?: boolean;
  episodes?: number[];
  files?: number[];
  /** Seconds the download took, ending at `at`. */
  took?: number;
}

function grab(g: SeedGrab): number {
  const name = g.indexer ?? INDEXER;
  const took = g.took === undefined ? null : g.took * 1000;
  const score = g.score ?? 1600;
  const parsed =
    parse(g.name, g.title === breakingBad ? "series" : "movie") ?? {};
  const verdict = {
    accepted: true,
    score,
    minScore: 0,
    matched: [],
    languages: [{ id: 1, name: "English" }],
    rejections: [],
  };
  const downloaded =
    took !== null && (g.state !== "failed" || g.failure === "download_failed");
  const id = run(
    `INSERT INTO grabs (title_id, version_id, release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict, is_upgrade,
       client_instance_id, client_job_id, state, failure, created_at, updated_at, download_started_at, download_done_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    g.title,
    g.version,
    `seed-${++jobs}`,
    g.name,
    indexerIds.get(name)!,
    name,
    Math.round(g.size),
    Math.round(g.at - (took ?? 0)),
    score,
    JSON.stringify(parsed),
    JSON.stringify(verdict),
    g.upgrade ? 1 : 0,
    sab,
    `SABnzbd_nzo_seed-${jobs}`,
    g.state,
    g.failure ?? null,
    Math.round(g.at - (took ?? 0) - 40_000),
    Math.round(g.at),
    downloaded ? Math.round(g.at - took) : null,
    downloaded && g.state !== "failed" ? Math.round(g.at) : null,
  );
  for (const e of g.episodes ?? [])
    run("INSERT INTO grab_episodes (grab_id, episode_id) VALUES (?, ?)", id, e);
  for (const f of g.files ?? [])
    run(
      "UPDATE files SET grab_id = ?, imported_at = ? WHERE id = ?",
      id,
      Math.round(g.at),
      f,
    );
  return id;
}

const fileOf = (versionId: number, episodeId: number) =>
  one<{ id: number; size: number; release_name: string }>(
    "SELECT f.id, f.size, f.release_name FROM files f JOIN file_episodes e ON e.file_id = f.id WHERE f.version_id = ? AND e.episode_id = ?",
    versionId,
    episodeId,
  );

// Activity pages Done and Failed as far back as there are Grabs: 64 older ones (no files behind them, like Grabs whose
// files were since replaced), one every four days for most of a year, every fifth of them failed.
for (let n = 63; n >= 0; n--) {
  const movie = n % 2 === 0;
  const failed = n % 5 === 4;
  grab({
    title: movie ? paddington : breakingBad,
    version: version(movie ? paddington : breakingBad),
    name: `${movie ? "Paddington.2014" : `Breaking.Bad.S01E0${(n % 7) + 1}`}.1080p.WEB-DL.DDP5.1.H.264-OLD${n}`,
    size: 4 * GB,
    at: Date.parse(dayFrom(-(9 + 4 * n))),
    state: failed ? "failed" : "imported",
    failure: failed ? "download_failed" : undefined,
    score: 1200,
    episodes: movie ? [] : [episode(1, (n % 7) + 1)],
  });
}
// Recently added lists the Imports of the last week.
const paddingtonFile = one<{ id: number; size: number; release_name: string }>(
  "SELECT id, size, release_name FROM files WHERE version_id = ?",
  version(paddington),
);
grab({
  title: paddington,
  version: version(paddington),
  name: paddingtonFile.release_name,
  size: paddingtonFile.size,
  at: now - 2 * DAY - 3 * HOUR,
  state: "imported",
  score: 1850,
  files: [paddingtonFile.id],
  took: 480,
});
const recent = [7, 8].map((n) => fileOf(version(breakingBad), episode(5, n)));
grab({
  title: breakingBad,
  version: version(breakingBad),
  name: recent[0]!.release_name,
  size: recent[0]!.size + recent[1]!.size,
  at: now - DAY - 7 * HOUR,
  state: "imported",
  episodes: [episode(5, 7), episode(5, 8)],
  files: recent.map((f) => f.id),
  took: 480,
});

// ---- The Stats screen's figures ----
// (imported Grabs, failed Grabs, searches, Hit rate, median answer in seconds) per indexer.
const indexers: Record<string, [number, number, number, number, number]> = {
  NZBgeek: [30, 1, 50, 0.81, 0.6],
  DrunkenSlug: [17, 0, 40, 0.74, 0.9],
  altHUB: [8, 3, 30, 0.52, 2.4],
  NZBPlanet: [5, 1, 25, 0.4, 1.1],
  [INDEXER]: [2, 0, 6, 0.9, 0.5],
};
const speeds = [
  18, 22, 25, 12, 28, 31, 24, 20, 26, 27, 15, 23, 29, 24, 21, 19, 25, 26, 14,
  30, 22, 24, 27, 23, 20, 28, 25, 22, 26, 24,
]; // MB/s by day ago, 0 first
/** Seconds the download client took for `size` bytes that day. */
const took = (size: number, at: number) =>
  size /
  (speeds[Math.min(29, Math.max(0, Math.floor((now - at) / DAY)))]! *
    1e6 *
    rnd.between(0.85, 1.15));
const atDay = (ago: number, hour: number, minute = 0) =>
  Math.floor(now / DAY) * DAY - ago * DAY + hour * HOUR + minute * 60_000;
const past = (at: number) => Math.min(at, now - 60_000);

// Grabs hours after the episode aired: Season 5 of Breaking Bad but the two Recently added.
let fills = 0;
for (const [resolution, numbers] of [
  ["hd", range(1, 6)],
  ["uhd", range(1, 4)],
] as const) {
  for (const n of numbers) {
    const file = fileOf(version(breakingBad, resolution), episode(5, n));
    const aired = Date.parse(
      one<{ air_date: string }>(
        "SELECT air_date FROM episodes WHERE id = ?",
        episode(5, n),
      ).air_date,
    );
    const at = past(
      aired + DAY + (2 + rnd.int(1, 7)) * HOUR + rnd.int(0, 59) * 60_000,
    );
    grab({
      title: breakingBad,
      version: version(breakingBad, resolution),
      name: file.release_name,
      indexer: n % 3 ? "NZBgeek" : "DrunkenSlug",
      size: file.size,
      at,
      state: "imported",
      episodes: [episode(5, n)],
      files: [file.id],
      took: took(file.size, at),
    });
    fills++;
  }
}
// Upgrades in the range, whose files bring the groups and the growth: WEB-DL 4K Season 4 and Bluray HD Season 3.
const upgraded = [
  ...range(1, 13).map((n) => ["uhd", 4, n] as const),
  ...range(1, 13).map((n) => ["hd", 3, n] as const),
];
for (const [i, [resolution, season, n]] of upgraded.entries()) {
  const file = fileOf(version(breakingBad, resolution), episode(season, n));
  const at = past(
    atDay(1 + Math.floor((i * 29) / 26), 9 + (i % 9), rnd.int(0, 59)),
  );
  grab({
    title: breakingBad,
    version: version(breakingBad, resolution),
    name: file.release_name,
    indexer: ["NZBgeek", "DrunkenSlug", "NZBgeek", "altHUB"][i % 4],
    size: file.size,
    at,
    state: "imported",
    upgrade: true,
    episodes: [episode(season, n)],
    files: [file.id],
    took: took(file.size, at),
  });
}
// The other finished Grabs of the last 30 days, imported by indexer and a few failed.
const imported = [
  1, 2, 0, 3, 2, 1, 4, 2, 2, 0, 1, 3, 2, 2, 7, 1, 0, 2, 3, 1, 2, 4, 1, 2, 3, 2,
  1, 3, 2, 2,
];
const failedOn = new Set([3, 8, 14, 18, 23, 28]);
const badIndexers = [
  "altHUB",
  "altHUB",
  "altHUB",
  "NZBgeek",
  "NZBPlanet",
  "altHUB",
];
const pool = Object.entries(indexers).flatMap(([name, [ok]]) =>
  Array<string>(ok).fill(name),
);
let failed = 0;
for (const day of range(0, 29)) {
  for (let i = 0; i < imported[day]!; i++) {
    const [season, number] = [rnd.int(1, 4), rnd.int(1, 7)];
    const size = rnd.between(2, 14) * 1e9;
    const at = past(atDay(day, rnd.int(1, 22), rnd.int(0, 59)));
    grab({
      title: breakingBad,
      version: version(breakingBad),
      name: `Breaking.Bad.S0${season}E0${number}.1080p.WEB-DL.DDP5.1.H.264-NTb`,
      indexer: rnd.pick(pool),
      size,
      at,
      state: "imported",
      episodes: [episode(season, number)],
      took: took(size, at),
    });
  }
  if (failedOn.has(day)) {
    const size = rnd.between(3, 9) * 1e9;
    const at = past(atDay(day, rnd.int(1, 22), rnd.int(0, 59)));
    grab({
      title: paddington,
      version: version(paddington),
      name: "Paddington.2014.2160p.WEB-DL.x265-FAIL",
      indexer: badIndexers[failed++ % badIndexers.length],
      size,
      at,
      state: "failed",
      failure: "download_failed",
      took: took(size, at),
    });
  }
}
// How often each indexer was asked in the 30 days, whether it answered, whether a Release fit and how long it took.
for (const [name, [, , searches, hit, answer]] of Object.entries(indexers)) {
  for (let i = 0; i < searches; i++) {
    const answered = rnd.next() > 0.04;
    const fit = answered && rnd.next() < hit;
    const releases = answered && rnd.next() < hit + 0.1 ? rnd.int(1, 30) : 0;
    run(
      "INSERT INTO indexer_searches (indexer_id, indexer_name, at, ok, releases, fit, duration_ms) VALUES (?, ?, ?, ?, ?, ?, ?)",
      indexerIds.get(name)!,
      name,
      Math.round(now - rnd.between(0, 29.9) * DAY),
      answered ? 1 : 0,
      releases,
      fit ? 1 : 0,
      answered
        ? Math.max(120, Math.round(answer * rnd.between(0.6, 1.4) * 1000))
        : 8000,
    );
  }
}
// What each Grab says of why it was made: it covers the Wanted episodes (or the Movie) it holds, unless it is an Upgrade,
// which replaces the files it holds at +250 on average. The Import replaced as many files as the Grab said it would.
const held =
  "MAX(1, (SELECT COUNT(*) FROM grab_episodes e WHERE e.grab_id = grabs.id))";
run(
  `UPDATE grabs SET covers_wanted = CASE WHEN is_upgrade = 1 THEN 0 ELSE ${held} END, replaces_files = CASE WHEN is_upgrade = 1 THEN ${held} ELSE 0 END, score_delta = CASE WHEN is_upgrade = 1 THEN 250 ELSE 0 END`,
);
run(
  "UPDATE grabs SET import_replaced = replaces_files WHERE state = 'imported'",
);

// Harbour Lights is filed; Paper Planets came down too, but its folder was there already, so its Import waits for a person.
// Songs for a Long Winter has nothing yet, and Night Bus EP is grabbed at the end.
run(
  "UPDATE albums SET monitored = 1, last_search_at = ?, next_search_at = ?",
  now - 6 * HOUR,
  now + 18 * HOUR,
);
const harbour = `${ROOT}/music/The Lantern Keepers/Harbour Lights`;
const planets = `${ROOT}/music/Mira Solano/Paper Planets`;
for (const dir of [harbour, planets]) mkdirSync(dir, { recursive: true });
for (const t of all<{
  disc: number;
  number: number;
  title: string;
  length_ms: number;
}>("SELECT * FROM album_tracks WHERE album_id = ?", albums[1]!)) {
  const path = `${harbour}/0${t.number} - ${t.title}.flac`;
  writeFileSync(path, "");
  run(
    "INSERT INTO album_files (album_id, disc, number, path, size, mtime_ms, codec, bitrate, bit_depth, imported_at) VALUES (?, ?, ?, ?, ?, 0, 'flac', 900000, 16, ?)",
    albums[1]!,
    t.disc,
    t.number,
    path,
    Math.round((t.length_ms * 900) / 8),
    now - DAY,
  );
}
run(
  `INSERT INTO grabs (album_id, release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state,
     stalled_reason, stalled_since, next_import_at, created_at, updated_at, download_started_at, download_done_at)
   VALUES (?, 'seed-album', 'Mira_Solano-Paper_Planets-CD-FLAC-2021-DEMO', ?, ?, 117000000, 0, 0, '{}', '{}', ?, 'SABnzbd_nzo_seed-album', 'importing', ?, ?, ?, ?, ?, ?, ?)`,
  albums[2]!,
  indexerIds.get(INDEXER)!,
  INDEXER,
  sab,
  `${planets} is there already`,
  now - HOUR,
  now + DAY,
  now - 2 * HOUR,
  now - HOUR,
  now - 2 * HOUR,
  now - HOUR,
);

// An Import in progress: Breaking Bad's S05E09-E10 came down as one Grab and the Import is checking its two files.
const importing = grab({
  title: breakingBad,
  version: version(breakingBad),
  name: "Breaking.Bad.S05E09-E10.1080p.WEB-DL.DD5.1.H.264-NTb",
  indexer: "NZBgeek",
  size: 3 * GB,
  at: now - 60_000,
  state: "importing",
  episodes: [episode(5, 9), episode(5, 10)],
  took: 1100,
});
run(
  "UPDATE grabs SET covers_wanted = 2, replaces_files = 0, score_delta = 0, import_checking = 2 WHERE id = ?",
  importing,
);
db.close();

// What the Profiles' sheets and cards show beyond TRaSH's data: where Upgrades stop (the cutoff quality and an
// Upgrade-until Score), the size limits and, on one custom Profile, its own quality order. Changing a Profile re-scores the
// files under it from the parse and probe just stored, so each popover's Custom Formats add up to its Score.
type Quality = { name: string; accepted: boolean };
type Limit = [min?: number, max?: number];
const bytes = ([min, max]: Limit) => ({
  min: min === undefined ? null : Math.round(min * GB),
  max: max === undefined ? null : Math.round(max * GB),
});
const overlay = (o: {
  until?: number;
  series?: string;
  movies?: string;
  episode?: Limit;
  movie?: Limit;
  qualities?: Quality[];
}) => ({
  overlay: {
    min_score: null,
    upgrade_until: o.until ?? null,
    series: { cutoff: o.series ?? null, qualities: o.qualities ?? null },
    movies: { cutoff: o.movies ?? null, qualities: null },
    episode_size: bytes(o.episode ?? []),
    movie_size: bytes(o.movie ?? []),
  },
});
const ladderOf = async (key: string) =>
  (
    await call<{ items: { key: string; series: { ladder: Quality[] } }[] }>(
      "GET",
      "/profiles/details",
    )
  ).items.find((p) => p.key === key)!.series.ladder;

await call(
  "PATCH",
  "/profiles/hd-primary",
  overlay({
    until: 1700,
    series: "WEBDL-1080p",
    movies: "Bluray-1080p",
    episode: [0.2, 10],
    movie: [1, 10],
  }),
);
// 4K also takes BluRay and Remux 2160p, which TRaSH's WEB profile leaves out; the Remux pack is then over the size limit.
await call(
  "PATCH",
  "/profiles/4k-primary",
  overlay({
    until: 2200,
    series: "WEBDL-2160p",
    movies: "WEBDL-2160p",
    episode: [0.5, 8],
    movie: [10, 80],
    qualities: (await ladderOf("4k-primary")).map(({ name, accepted }) => ({
      name,
      accepted:
        accepted || name === "Bluray-2160p" || name === "Bluray-2160p Remux",
    })),
  }),
);
const small = await call<{ key: string }>("POST", "/profiles", {
  name: "HD, small files",
  copy_from: "hd-primary",
});
await call(
  "PATCH",
  `/profiles/${small.key}`,
  overlay({
    series: "WEBDL-1080p",
    episode: [undefined, 3],
    qualities: (await ladderOf(small.key)).map(({ name, accepted }) => ({
      name,
      accepted: accepted && !name.includes("Remux"),
    })),
  }),
);

// A Grab downloading: the fake indexer offers nothing unless its releases are on, so they are on only for this.
const releases = async (on: 0 | 1) => {
  const response = await fetch(`${FAKE}/_ctl?releases=${on}`);
  if (!response.ok) throw new Error(`fake: ${response.status}`);
};
await releases(1);
try {
  await grabBluRay(call, peru);
} finally {
  await releases(0);
}

const offered = await call<{ items: { id: string }[] }>(
  "GET",
  `/music/albums/${albums[4]}/releases`,
);
await call(
  "POST",
  `/music/albums/${albums[4]}/releases/${offered.items[0]!.id}/grab`,
);

// Requests: Ellie's fulfilled and waiting, and more from Sam and Jo.
const requests: [
  who: [string, string],
  tmdb: number,
  daysAgo: number,
  tookHours: number | null,
][] = [
  [["demo-ellie", "Ellie"], 116149, 12, 5],
  [["demo-ellie", "Ellie"], 346648, 3, null],
  [["demo-sam", "Sam"], 116149, 6, 30],
  [["demo-sam", "Sam"], 559969, 2, null],
  [["demo-jo", "Jo"], 516729, 1, null],
];
for (const [n, [[id, name], tmdb_id]] of requests.entries()) {
  await call("POST", "/requests", {
    source: "plex",
    source_request_id: `demo-${n}`,
    requester: { id, name },
    title: { kind: "movie", tmdb_id },
    resolutions: [{ resolution: "hd" }],
  });
}

await searchesDone();

// The API stamps them all with now: move them back, and the fulfilled ones' Versions to some hours after the ask.
({ db, all, one, run } = open());

const demoPicture = `${args.covers}/album-a1b0c000-0000-4000-8000-000000000001.jpg`;
/** A YouTube show and its folder. The demo's yt-dlp knows only albums, so its description and pictures count as filled in. */
function youtubeShow(youtubeId: string, title: string, description: string) {
  const folder = `${title} (YouTube)`;
  mkdirSync(`${ROOT}/tv/${folder}/Season 01`, { recursive: true });
  copyFileSync(demoPicture, `${ROOT}/tv/${folder}/poster.jpg`);
  writeFileSync(
    `${ROOT}/tv/${folder}/tvshow.nfo`,
    `<tvshow>\n  <title>${title} (YouTube)</title>\n  <mpaa>TV-Y</mpaa>\n</tvshow>\n`,
  );
  return run(
    "INSERT INTO youtube_channels (youtube_id, title, root_folder, folder, added_at, description, details, written_rating) VALUES (?, ?, ?, ?, ?, ?, 3, 'TV-Y')",
    youtubeId,
    title,
    `${ROOT}/tv`,
    folder,
    now - 20 * DAY,
    description,
  );
}
const tales = youtubeShow(
  "UCdemoHarbourTales0000000",
  "Harbour Tales",
  "Short stories from a small harbour, read aloud.",
);
const seasons: [string, string, string[]][] = [
  ["", "Videos", ["The Lighthouse Cat", "A Boat Called Tuesday"]],
  [
    "PLdemoBedtime",
    "Bedtime Stories",
    ["The Sleepy Crane", "Fog Horn Lullaby", "Seven Small Anchors"],
  ],
  ["PLdemoSeaSongs", "Sea Songs", ["Row, Row, Rest"]],
];
for (const [s, [playlist, title, videos]] of seasons.entries()) {
  run(
    "INSERT INTO youtube_seasons (channel_id, number, playlist_id, title, next_number) VALUES (?, ?, ?, ?, ?)",
    tales,
    s + 1,
    playlist,
    title,
    videos.length + 1,
  );
  for (const [v, name] of videos.entries()) {
    const path = `${ROOT}/tv/Harbour Tales (YouTube)/Season 0${s + 1}/Harbour Tales (YouTube) - S0${s + 1}E0${v + 1} - ${name}.mp4`;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
    copyFileSync(demoPicture, path.replace(/\.mp4$/, "-thumb.jpg"));
    run(
      "INSERT INTO youtube_videos (youtube_id, channel_id, season, number, title, path, size, added_at, details, kids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 3, 1)",
      `demoVideo${s}${v}`,
      tales,
      s + 1,
      v + 1,
      name,
      path,
      (180 + 40 * v) * 1_000_000,
      now - (12 - v) * DAY,
    );
  }
}
/** A follow last checked some hours ago, with videos in these states. */
function youtubeFollow(
  kind: string,
  youtubeId: string,
  title: string,
  show: number,
  ago: number,
  states: string[],
) {
  const id = run(
    "INSERT INTO youtube_follows (kind, youtube_id, title, channel_id, checked_at, next_check_at) VALUES (?, ?, ?, ?, ?, ?)",
    kind,
    youtubeId,
    title,
    show,
    now - ago * HOUR,
    now + (12 - ago) * HOUR,
  );
  for (const [n, state] of states.entries())
    run(
      "INSERT INTO youtube_follow_videos (follow_id, youtube_id, title, state, next_try_at) VALUES (?, ?, ?, ?, ?)",
      id,
      `demoFollow${n}`,
      "A new story",
      state,
      now + 6 * HOUR,
    );
}
youtubeFollow(
  "channel",
  "UCdemoHarbourTales0000000",
  "Harbour Tales",
  tales,
  3,
  ["failed", "skipped", "skipped"],
);
youtubeFollow("playlist", "PLdemoBedtime", "Bedtime Stories", tales, 3, [
  "waiting",
]);
youtubeFollow(
  "channel",
  "UCdemoTinyWorkshop000000",
  "Tiny Workshop",
  youtubeShow("UCdemoTinyWorkshop000000", "Tiny Workshop", "Small repairs."),
  0,
  [],
);

for (const [n, [, , daysAgo, tookHours]] of requests.entries()) {
  const created = atDay(daysAgo, 14);
  const id = one<{ id: number }>(
    "SELECT id FROM requests WHERE source_request_id = ?",
    `demo-${n}`,
  ).id;
  run("UPDATE requests SET created_at = ? WHERE id = ?", created, id);
  if (tookHours !== null)
    run(
      "UPDATE request_versions SET filled_at = ? WHERE request_id = ?",
      created + tookHours * HOUR,
      id,
    );
}

// What the last search of each Version without a file found, and the next search a few hours on, past the sweep that runs
// now: (Version, hours ago, Releases, rejections: [code, detail, count], hours until the next search).
const lastSearches: [
  number,
  number,
  number,
  [string, string | undefined, number][],
  number,
][] = [
  [version(paddington2), 2, 23, [["language", "German", 23]], 4],
  [
    version(elCamino),
    5,
    11,
    [
      ["below_min_score", undefined, 7],
      ["resolution", undefined, 4],
    ],
    19,
  ],
  [
    version(breakingBad, "uhd"),
    1,
    37,
    [
      ["below_min_score", undefined, 21],
      ["resolution", undefined, 9],
      ["language", "German", 7],
    ],
    3,
  ],
];
for (const [v, ago, releases, reasons, next] of lastSearches) {
  // The rows the searches left, one per Movie and one per episode of a Series.
  run(
    "UPDATE searches SET at = ?, releases = ?, reasons = ? WHERE version_id = ?",
    now - ago * HOUR,
    releases,
    JSON.stringify(
      reasons.map(([code, detail, count]) => ({ code, detail, count })),
    ),
    v,
  );
  run(
    "UPDATE search_state SET next_missing_at = ? WHERE version_id = ?",
    now + next * HOUR,
    v,
  );
}
// The Log: a week of events, written as the app records them, oldest first.
type Grab = { id: number; title_id: number; release_name: string };
const finished = all<Grab>(
  "SELECT id, title_id, release_name FROM grabs WHERE state != 'importing' ORDER BY id DESC",
);
const gb = finished.find((g) => g.title_id === breakingBad) ?? finished[0]!;
const gp = finished.find((g) => g.title_id === paddington) ?? finished[0]!;

interface Entry {
  title?: number;
  grab?: number;
  routine?: boolean;
  data?: Record<string, unknown>;
}

/** Who or what started the entry and why: (trigger_kind, trigger_actor, trigger_via, reason). */
function triggerOf(
  kind: string,
  message: string,
  data?: Record<string, unknown>,
): [string, string | null, string | null, string] {
  if (kind === "search") {
    return message.includes("by hand")
      ? [
          "person",
          "demo",
          "searchVersion",
          "chosen by hand: Search now on the Title page",
        ]
      : ["sweep", null, null, "due: its next search time came"];
  }
  if (kind === "grab") {
    if (data?.by === "by_hand")
      return ["person", "demo", "grabRelease", "chosen by hand"];
    if (data?.by === "by_rss")
      return [
        "rss",
        null,
        null,
        "RSS: a new Release matched what the Version is missing",
      ];
    return ["sweep", null, null, "chosen by a search"];
  }
  if (
    ["import", "grab_failed", "import_rejected", "import_stalled"].includes(
      kind,
    )
  )
    return ["import", null, null, "the download finished"];
  if (kind === "request")
    return ["request", null, "Plex", "request: asked for in Plex"];
  if (kind === "adoption" || kind === "adoption_scanned")
    return ["person", "demo", "commitAdoption", "adoption: chosen by hand"];
  return [
    "job",
    null,
    kind === "title_refreshed" ? "refresh" : "health",
    "scheduled run",
  ];
}

const log: (string | number | null)[][] = [];
function event(
  daysAgo: number,
  hour: number,
  minute: number,
  kind: string,
  message: string,
  { title, grab: grabId, routine, data }: Entry = {},
) {
  const at = atDay(daysAgo, hour, minute);
  if (at > now - 120_000) return;
  log.push([
    at,
    kind,
    routine ? 1 : 0,
    title ?? null,
    title === undefined ? null : version(title),
    grabId ?? null,
    message,
    data ? JSON.stringify(data) : null,
    ...triggerOf(kind, message, data),
  ]);
}

for (let day = 7; day >= 0; day--) {
  for (const [burst, hour] of [3, 13].entries()) {
    for (let i = 0; i < 8 + ((day + burst) % 5); i++) {
      const title = [paddington2, elCamino, peru, breakingBad, paddington][
        (i + day) % 5
      ]!;
      const grabbed = ["5 1 3", "1 0 2", "0 1 4"].includes(
        `${day} ${burst} ${i}`,
      );
      const scope = title === breakingBad ? "S05" : "";
      event(
        day,
        hour,
        i * 2,
        "search",
        `Searched${(i + day) % 2 ? " by hand" : ""}${scope && ` for ${scope}`} in HD: ${grabbed ? "grabbed 1 Release" : "nothing to grab"}`,
        {
          title,
          routine: true,
          data: {
            scope,
            resolution: "hd",
            releases: rnd.int(11, 37),
            grabbed: grabbed ? 1 : 0,
            result: grabbed ? "grabbed" : "nothing_fit",
          },
        },
      );
    }
  }
  const path = `${ROOT}/tv/${seriesFolder}/Season 05/e.mkv`;
  event(
    day,
    9,
    15,
    "title_refreshed",
    "Refreshed from the metadata providers",
    { title: breakingBad, routine: true },
  );
  event(day, 10, 2, "grab", `Sent ${gb.release_name} to the download client`, {
    title: breakingBad,
    grab: gb.id,
    data: { by: ["by_search", "by_hand", "by_rss"][day % 3] },
  });
  event(day, 10, 15, "import", `Imported ${gb.release_name} as ${path}`, {
    title: breakingBad,
    grab: gb.id,
    data: { path },
  });
  event(day, 11, 31, "request", "Request from Ellie via Plex", {
    title: paddington2,
  });
  event(
    day,
    21,
    5,
    "adoption_scanned",
    "Adoption scan: 4 matched, 0 need a choice, 0 skipped",
    { routine: true },
  );
}
const outage = (key: string, kind: string, severity: string) => ({
  key,
  kind,
  severity,
});
const client = outage(
  "download_client",
  "download_client_unreachable",
  "blocking",
);
event(6, 8, 30, "adoption", "Adopted El Camino (2019) in HD", {
  title: elCamino,
});
event(
  5,
  18,
  2,
  "grab_failed",
  `Download failed (encrypted): ${gp.release_name}`,
  { title: paddington, grab: gp.id },
);
event(4, 6, 12, "health_raised", "SABnzbd refused the connection", {
  data: client,
});
event(4, 6, 40, "health_cleared", "Cleared: SABnzbd refused the connection", {
  data: {
    ...client,
    waited: 2,
    lost: 0,
    attempts: [6 * 60 + 12, 6 * 60 + 20, 6 * 60 + 30].map((m) =>
      new Date(atDay(4, 0, m)).toISOString(),
    ),
    recovered_at: new Date(atDay(4, 6, 40)).toISOString(),
  },
});
event(
  3,
  15,
  20,
  "import_rejected",
  `Import of ${gb.release_name} rejected: not_upgrade`,
  { title: breakingBad, grab: gb.id },
);
event(
  2,
  12,
  50,
  "import_stalled",
  `Import of ${gp.release_name} stalled: ${ROOT}/movies is not writable`,
  { title: paddington, grab: gp.id },
);
event(
  1,
  17,
  40,
  "original_offered",
  "Paddington in Peru has the Original Language only: accept or dismiss it in Needs attention",
  { title: peru, routine: true },
);
event(
  1,
  18,
  2,
  "grab_failed",
  `Download failed (encrypted): ${gp.release_name}`,
  { title: paddington, grab: gp.id },
);
event(0, 0, 40, "health_raised", "SABnzbd refused the connection", {
  data: client,
});
event(0, 0, 55, "health_raised", "Plex refused the connection", {
  data: outage("media_server", "media_server_unreachable", "warning"),
});
// Events get ids in the order they are written and the Log lists by id, so the ones the API wrote a moment ago make way.
db.transaction(() => {
  run("DELETE FROM events");
  for (const row of log.toSorted(
    (a, b) => (a[0] as number) - (b[0] as number),
  )) {
    run(
      "INSERT INTO events (at, kind, routine, title_id, version_id, grab_id, message, data, trigger_kind, trigger_actor, trigger_via, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ...row,
    );
  }
})();
db.close();

console.log(
  `seed: 6 Titles, 4 Albums, 2 YouTube shows, ${files.length} files, ${fills} fills, 2 Grabs downloading, ${requests.length} Requests`,
);
