// Grows a seeded demo to a big Library, for measuring: demo.sh start runs it after seed.ts when DEMO_TITLES is set.
//
//   bun seed_big.ts --db <config>/kestrel.db --media DIR --titles N
//
// Straight into SQLite, as seed.ts does, so 4,000 Titles take a few seconds. Adds N minus what is there: three Movies to
// one Series, named from word lists (the same every run). Of the Movies, about 55 % have an HD file, 12 % a 4K one too,
// 23 % have none and are Wanted, and 10 % are not monitored. A Series has 2 to 6 Seasons of 6 to 12 episodes; 60 % have
// an HD file for every aired episode, 15 % a 4K one for the first Seasons, 20 % are missing the latest Season's last
// episodes (Wanted), 8 % are not monitored, and the newest episodes have not aired. A few hundred finished Grabs give
// Activity's history more to page. Empty files are made on disk where the rows say they are.
import { Database } from "bun:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DAY, dayFrom, GB, HOUR, options, random } from "./lib.ts";

const args = options("db", "media", "titles");
const rnd = random(4000);
const now = Date.now();
const db = new Database(args.db, { strict: true });
db.run("PRAGMA busy_timeout = 60000");
db.run("PRAGMA foreign_keys = ON");

type Value = string | number | null;
const one = <T>(sql: string, ...values: Value[]) =>
  db.query<T, Value[]>(sql).get(...values);
const insert = (table: string, row: Record<string, Value>) =>
  Number(
    db
      .query(
        `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(
          row,
        )
          .map(() => "?")
          .join(", ")})`,
      )
      .run(...Object.values(row)).lastInsertRowid,
  );

const have = one<{ n: number }>("SELECT count(*) AS n FROM titles")!.n;
const want = Number(args.titles) - have;
if (!(want > 0)) throw new Error(`seed_big: ${have} Titles already`);

type Snapshot = { parsed_release: string; probe: string };
const like = (kind: string, resolution: string) =>
  one<Snapshot>(
    "SELECT f.parsed_release, f.probe FROM files f JOIN versions v ON v.id = f.version_id JOIN titles t ON t.id = v.title_id WHERE t.kind = ? AND v.resolution = ? LIMIT 1",
    kind,
    resolution,
  );
const movieHd = like("movie", "hd");
const any4k = like("series", "uhd");
const episodeHd = like("series", "hd");
if (!movieHd || !any4k || !episodeHd)
  throw new Error("seed_big: run it after seed.ts");
const indexer = one<{ id: number }>(
  "SELECT id FROM plugin_instances WHERE contract LIKE 'indexer%' LIMIT 1",
)!.id;
const client = one<{ id: number }>(
  "SELECT id FROM plugin_instances WHERE plugin_id = 'sabnzbd' LIMIT 1",
)!.id;

const A =
  "Silent Golden Crimson Hidden Broken Last First Dark Bright Lost Wild Iron Paper Glass Winter Summer Midnight Distant Hollow Burning Quiet Fallen Rising Secret Electric Velvet Savage Gentle Frozen".split(
    " ",
  );
const B =
  "River Garden Empire Harbor Signal Mirror Kingdom Circus Orchard Station Lantern Voyage Archive Frontier Shadow Meridian Outpost Cascade Carnival Horizon Citadel Reckoning Inheritance Eclipse Covenant Odyssey Pursuit Masquerade Expedition Uprising".split(
    " ",
  );
const C =
  "of the North|in Paris|Returns|Rising|Begins|Forever|Unbound|Reloaded|Redux|Awakens|at Dawn|of Tomorrow||||".split(
    "|",
  );
const used = new Set<string>();
function name(): string {
  for (;;) {
    const n = `${rnd.pick(A)} ${rnd.pick(B)} ${rnd.pick(C)}`.trim();
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
}

/** The index of the weight a draw lands in. */
function weighted(...weights: number[]) {
  let at = rnd.next();
  const i = weights.findIndex((w) => (at -= w) < 0);
  return i < 0 ? weights.length - 1 : i;
}

const files: string[] = [];
const two = (n: number) => String(n).padStart(2, "0");
const ago = (days: number) => now - rnd.int(1, days) * DAY;

function file(
  version: number,
  path: string,
  size: number,
  release: string,
  snapshot: Snapshot,
  score: number,
  days: number,
) {
  files.push(path);
  return insert("files", {
    version_id: version,
    path,
    size,
    release_name: release,
    parsed_release: snapshot.parsed_release,
    probe: snapshot.probe,
    score,
    imported_at: ago(days),
  });
}

const added = now - 200 * DAY;
const version = (title: number, resolution: "hd" | "uhd") =>
  insert("versions", {
    title_id: title,
    resolution,
    profile_key: resolution === "hd" ? "hd-primary" : "4k-primary",
    added_at: added,
  });
let series = 0;
let episodeCount = 0;

db.transaction(() => {
  const movieVersions: { version: number; title: number; name: string }[] = [];
  for (let i = 0; i < want; i++) {
    const isSeries = i % 4 === 3;
    const n = name();
    const year = rnd.int(1985, 2026);
    const folder = `${n} (${year}) {${isSeries ? "tvdb" : "tmdb"}-${800000 + i}}`;
    const monitored = rnd.next() < (isSeries ? 0.08 : 0.1) ? 0 : 1;
    const root = `${args.media}/${isSeries ? "tv" : "movies"}`;
    const title = insert("titles", {
      kind: isSeries ? "series" : "movie",
      tmdb_id: isSeries ? null : 800000 + i,
      tvdb_id: isSeries ? 800000 + i : null,
      title: n,
      original_title: n,
      primary_title: n,
      year,
      original_language: "en",
      overview: `${n}: a made-up Title for a big demo Library.`,
      runtime_minutes: isSeries ? 47 : 105,
      monitored,
      series_monitor: isSeries ? "all" : null,
      root_folder: root,
      folder,
      added_at: added,
      refreshed_at: added,
      tmdb_vote_average: Math.round(rnd.between(4, 9) * 10) / 10,
      tmdb_vote_count: rnd.int(50, 9000),
      network: isSeries ? "AMC" : null,
      tvdb_status: isSeries
        ? rnd.next() < 0.6
          ? "ended"
          : "continuing"
        : null,
    });
    const dotted = n.replaceAll(" ", ".");
    if (!isSeries) {
      const state = weighted(0.55, 0.12, 0.23, 0.1); // HD file, HD and 4K, none, none
      const hd = version(title, "hd");
      movieVersions.push({ version: hd, title, name: dotted });
      if (state <= 1)
        file(
          hd,
          `${root}/${folder}/${folder} - [HD][Bluray-1080p][x264]-DEMO.mkv`,
          rnd.int(4, 14) * GB,
          `${dotted}.${year}.1080p.BluRay.DTS.5.1.x264-DEMO`,
          movieHd,
          rnd.pick([1500, 1800, 1900]),
          180,
        );
      if (state === 1)
        file(
          version(title, "uhd"),
          `${root}/${folder}/${folder} - [4K][WEBDL-2160p][HEVC]-DEMO.mkv`,
          rnd.int(15, 40) * GB,
          `${dotted}.${year}.2160p.WEB-DL.DDP5.1.HDR.H.265-DEMO`,
          any4k,
          2100,
          90,
        );
      continue;
    }
    series++;
    const seasons = rnd.int(2, 6);
    const shape = weighted(0.6, 0.15, 0.2, 0.05); // complete, complete and 4K, missing the newest Season's last, nothing
    const hd = version(title, "hd");
    const uhd = shape === 1 ? version(title, "uhd") : null;
    for (let s = 1; s <= seasons; s++) {
      insert("seasons", { title_id: title, number: s, monitored: 1 });
      const count = rnd.int(6, 12);
      const newest = s === seasons;
      for (let e = 1; e <= count; e++) {
        let air = dayFrom(
          (e - count) * 7 -
            (seasons - s) * 120 -
            (newest ? rnd.pick([0, 0, 0, -20, 40]) : 0),
        );
        if (newest && shape === 2 && e > count - 2)
          air = dayFrom(-10 - (count - e));
        if (newest && e === count && rnd.next() < 0.3)
          air = dayFrom(rnd.int(2, 60)); // not aired yet
        const episode = insert("episodes", {
          title_id: title,
          season: s,
          number: e,
          name: `Episode ${e}`,
          primary_name: `Episode ${e}`,
          overview: `Season ${s}, episode ${e} of ${n}.`,
          air_date: air,
        });
        episodeCount++;
        if (
          air > dayFrom(0) ||
          shape === 3 ||
          (shape === 2 && newest && e > count - 2)
        )
          continue;
        const path = `${root}/${folder}/Season ${two(s)}/${n} - S${two(s)}E${two(e)}`;
        const release = `${dotted}.S${two(s)}E${two(e)}`;
        const f = file(
          hd,
          `${path} - [HD][WEBDL-1080p][x264]-DEMO.mkv`,
          rnd.int(1, 3) * GB,
          `${release}.1080p.WEB-DL.DDP5.1.H.264-DEMO`,
          episodeHd,
          1700,
          150,
        );
        insert("file_episodes", {
          file_id: f,
          version_id: hd,
          episode_id: episode,
        });
        if (uhd !== null && s <= 2) {
          const f4 = file(
            uhd,
            `${path} - [4K][WEBDL-2160p][HEVC]-DEMO.mkv`,
            rnd.int(3, 6) * GB,
            `${release}.2160p.WEB-DL.DDP5.1.HDR.H.265-DEMO`,
            any4k,
            2100,
            90,
          );
          insert("file_episodes", {
            file_id: f4,
            version_id: uhd,
            episode_id: episode,
          });
        }
      }
    }
  }
  // A few hundred finished Grabs for Activity's history.
  for (const [k, m] of movieVersions.slice(0, 400).entries()) {
    const at = now - (k * 11 + 5) * HOUR;
    insert("grabs", {
      title_id: m.title,
      version_id: m.version,
      release_guid: `big-${k}`,
      release_name: `${m.name}.1080p.BluRay.x264-DEMO`,
      indexer_id: indexer,
      indexer_name: "Demo Indexer",
      size: 6 * GB,
      published_at: at,
      score: 1800,
      parsed: "{}",
      verdict: "{}",
      client_instance_id: client,
      client_job_id: `SABnzbd_nzo_big-${k}`,
      state: "imported",
      created_at: at,
      updated_at: at,
    });
  }
})();
db.close();

for (const path of files) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "", { flag: "a" });
}
console.log(
  `seed_big: ${want} Titles (${series} Series), ${episodeCount} episodes, ${files.length} files`,
);
