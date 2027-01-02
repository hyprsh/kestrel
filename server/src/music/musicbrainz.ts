/**
 * MusicBrainz, which names the albums and their tracks. It allows one request per second per address, and answers 503
 * when it is busy, often several times in a row: requests wait in one line, and a busy answer is asked again.
 */
import { MetadataError } from "../metadata/error.ts";
import { type Fetch, getJson } from "../metadata/http.ts";
import {
  type Json,
  object,
  objects,
  positive,
  strings,
  text,
} from "../metadata/read.ts";

const provider = "MusicBrainz";
const realUrl = "https://musicbrainz.org/ws/2";
const gapMs = 1100;
/** How long one answer is waited for while MusicBrainz is busy, the turns of others included. */
const patienceMs = 45_000;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxName = 500;
/** No real album comes near it. */
const maxTracks = 1000;
/** More words of a search than these are not asked for. */
const maxWords = 20;
const maxEditions = 10;

export const isMbid = (id: string) => uuid.test(id);

/** An album as the search finds it: a release group, which stands for all editions of one album. */
export interface FoundAlbum {
  mbid: string;
  artist: string;
  title: string;
  type: string;
  year: number | null;
}

export interface Track {
  disc: number;
  number: number;
  title: string;
  artist: string;
  lengthMs: number | null;
}

export interface FullAlbum extends FoundAlbum {
  releaseMbid: string;
  tracks: Track[];
}

/**
 * Asks for albums with every word in their title or artist, or "" without a word. In quotes nothing of a word is read as
 * search syntax.
 */
const everyWord = (query: string) =>
  query
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, maxWords)
    .map((word) => `"${word.replace(/["\\]/g, " ")}"`)
    .map((w) => `(releasegroup:${w} OR artist:${w} OR creditname:${w})`)
    .join(" AND ");

const name = (v: unknown) => text(v).trim().slice(0, maxName);

function artistOf(record: Json): string {
  const parts = objects(record["artist-credit"]).map(
    (part) =>
      (text(part.name) || text(object(part.artist).name)) +
      text(part.joinphrase),
  );
  return name(parts.join(""));
}

/** null for a record without an id, a title or an artist. */
function albumOf(record: Json): FoundAlbum | null {
  const mbid = text(record.id);
  const title = name(record.title);
  const artist = artistOf(record);
  if (!isMbid(mbid) || !title || !artist) return null;
  return {
    mbid,
    artist,
    title,
    type: name(
      [text(record["primary-type"]), ...strings(record["secondary-types"])]
        .filter(Boolean)
        .join(", "),
    ),
    year:
      Number(
        /^(\d{4})(-|$)/.exec(text(record["first-release-date"]))?.[1] ?? 0,
      ) || null,
  };
}

interface Edition {
  mbid: string;
  tracks: number;
  official: boolean;
  video: boolean;
  date: string;
}

function editionOf(record: Json): Edition | null {
  const mbid = text(record.id);
  const media = objects(record.media);
  const tracks = media.reduce(
    (sum, m) => sum + (positive(m["track-count"]) ?? 0),
    0,
  );
  if (!isMbid(mbid) || !tracks || tracks > maxTracks) return null;
  return {
    mbid,
    tracks,
    official: text(record.status) === "Official",
    video: media.some((m) => /dvd|blu-ray|vhs/i.test(text(m.format))),
    // Without a date it sorts last.
    date: text(record.date) || "9999",
  };
}

/**
 * The edition that stands for the album: official and without a video disc if there is one, with the number of tracks
 * most editions have, and of those the oldest.
 */
export function pickEdition(all: Edition[]): Edition | null {
  const only = (list: Edition[], keep: (e: Edition) => boolean) => {
    const kept = list.filter(keep);
    return kept.length ? kept : list;
  };
  const fit = only(
    only(all, (e) => e.official),
    (e) => !e.video,
  );
  const count = new Map<number, number>();
  for (const e of fit) count.set(e.tracks, (count.get(e.tracks) ?? 0) + 1);
  return (
    fit.toSorted(
      (a, b) =>
        count.get(b.tracks)! - count.get(a.tracks)! ||
        a.tracks - b.tracks ||
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0),
    )[0] ?? null
  );
}

/** The tracks of every disc, by their place on it: a record's own numbers can be "A1". */
function tracksOf(release: Json): Track[] {
  const albumArtist = artistOf(release);
  return objects(release.media).flatMap((medium, m) =>
    objects(medium.tracks).map((track, t) => ({
      disc: m + 1,
      number: t + 1,
      title: name(track.title) || `Track ${t + 1}`,
      artist: artistOf(track) || albumArtist,
      lengthMs: positive(track.length),
    })),
  );
}

export interface MusicBrainzOptions {
  version: string;
  /** A stand-in for the real service. */
  baseUrl?: string;
  fetch?: Fetch;
  /** The time between two requests, and how long a busy MusicBrainz is waited for; tests shorten them. */
  gapMs?: number;
  patienceMs?: number;
}

export class MusicBrainz {
  #baseUrl: string;
  #fetch: Fetch;
  #gapMs: number;
  #patienceMs: number;
  #agent: string;
  #line: Promise<unknown> = Promise.resolve();

  constructor(options: MusicBrainzOptions) {
    this.#baseUrl = options.baseUrl ?? realUrl;
    this.#fetch = options.fetch ?? fetch;
    this.#gapMs = options.gapMs ?? gapMs;
    this.#patienceMs = options.patienceMs ?? patienceMs;
    // MusicBrainz blocks programs that do not say what they are and where they come from.
    this.#agent = `Kestrel/${options.version} ( https://github.com/hyprsh/kestrel )`;
  }

  /** Waits for its turn: the next request starts a gap after this one did, and not before this one is answered. */
  #turn<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const turn = this.#line.then(async () => {
      signal.throwIfAborted();
      const gap = Bun.sleep(this.#gapMs);
      try {
        return await work();
      } finally {
        await gap;
      }
    });
    this.#line = turn.catch(() => {});
    return turn;
  }

  async #get(
    path: string,
    query: Record<string, string> | URLSearchParams,
    asker?: AbortSignal,
  ): Promise<Json> {
    const patience = AbortSignal.timeout(this.#patienceMs);
    const signal = asker ? AbortSignal.any([asker, patience]) : patience;
    const params = new URLSearchParams(query);
    params.set("fmt", "json");
    const url = `${this.#baseUrl}/${path}?${params}`;
    const busyError = () =>
      new MetadataError("unavailable", "MusicBrainz is busy, try again later");
    for (;;) {
      let busy = false;
      try {
        return object(
          await this.#turn(signal, () =>
            getJson({
              provider,
              fetch: this.#fetch,
              url,
              init: {
                headers: { "User-Agent": this.#agent },
                redirect: "error",
              },
              signal,
              onResponse: (response) => {
                busy = response.status === 503 || response.status === 429;
              },
            }),
          ),
        );
      } catch (error) {
        asker?.throwIfAborted();
        if (patience.aborted) throw busyError();
        // It says to come back after a second, which the turns keep.
        if (!busy) throw error;
      }
    }
  }

  /** What a typed artist and album could mean, best first. Single songs are left out. `signal`: nobody waits any more. */
  async search(query: string, signal?: AbortSignal): Promise<FoundAlbum[]> {
    const ask = async (params: Record<string, string>) =>
      objects(
        (await this.#get("release-group", params, signal))["release-groups"],
      ).filter((g) => text(g["primary-type"]) !== "Single");
    const all = everyWord(query);
    const found = all
      ? await ask({ query: `${all} AND NOT primarytype:single`, limit: "100" })
      : [];
    // MusicBrainz puts titles first that repeat the artist, such as tributes. What has many editions is the known album.
    const editions = (g: Json) => positive(g.count) ?? 0;
    found.sort((a, b) => editions(b) - editions(a));
    // For a word that is misspelled or not finished: what has any of them. dismax reads no search syntax either.
    const some = found.length
      ? found
      : await ask({ query, dismax: "true", limit: "50" });
    return some.flatMap((g) => albumOf(g) ?? []);
  }

  /** The albums these addresses of other services belong to; null when MusicBrainz has none of them. Singles are left out. */
  async albumsAt(
    addresses: string[],
    signal?: AbortSignal,
  ): Promise<FoundAlbum[] | null> {
    const query = new URLSearchParams(
      addresses.map((address) => ["resource", address]),
    );
    query.set("inc", "release-rels release-group-rels");
    // One address is answered by itself, or with 404.
    const answer = await this.#known("url", query, signal);
    const links = (
      addresses.length > 1 ? objects(answer?.urls) : objects([answer])
    ).flatMap((url) => objects(url.relations));
    const ids = (entity: string) =>
      links.map((l) => text(object(l[entity]).id)).filter(isMbid);
    const groups = [...new Set(ids("release_group"))];
    const releases = [...new Set(ids("release"))];
    if (!groups.length && !releases.length) return null;
    const found = new Map<string, FoundAlbum>();
    // Each costs a request, and nearly always there is one.
    for (const [entity, mbid] of [
      ...groups.map((id) => ["release-group", id] as const),
      ...releases.map((id) => ["release", id] as const),
    ].slice(0, 3))
      for (const a of (await this.albumsOf(entity, mbid, signal)) ?? [])
        found.set(a.mbid, a);
    return [...found.values()];
  }

  /** The album one of MusicBrainz's own pages is about; null when there is no such page, empty for a single. */
  async albumsOf(
    entity: "release-group" | "release",
    mbid: string,
    signal?: AbortSignal,
  ): Promise<FoundAlbum[] | null> {
    const inc = { inc: "artist-credits" };
    const answer =
      entity === "release"
        ? await this.#known("release-group", { release: mbid, ...inc }, signal)
        : await this.#known(`release-group/${mbid}`, inc, signal);
    if (!answer) return null;
    return (
      entity === "release" ? objects(answer["release-groups"]) : [answer]
    ).flatMap((g) =>
      text(g["primary-type"]) === "Single" ? [] : (albumOf(g) ?? []),
    );
  }

  /** null for what MusicBrainz does not have. */
  #known(
    path: string,
    query: Record<string, string> | URLSearchParams,
    signal?: AbortSignal,
  ): Promise<Json | null> {
    return this.#get(path, query, signal).catch((error) => {
      if (error instanceof MetadataError && error.code === "not_found")
        return null;
      throw error;
    });
  }

  async #editions(mbid: string, signal?: AbortSignal): Promise<Edition[]> {
    const query = { "release-group": mbid, inc: "media", limit: "100" };
    const { releases } = await this.#get("release", query, signal);
    return objects(releases).flatMap((r) => editionOf(r) ?? []);
  }

  async #tracks(
    releaseMbid: string,
    signal?: AbortSignal,
  ): Promise<Track[] | null> {
    const query = { inc: "recordings artist-credits" };
    const release = await this.#get(`release/${releaseMbid}`, query, signal);
    const tracks = tracksOf(release);
    return tracks.length && tracks.length <= maxTracks ? tracks : null;
  }

  /**
   * The album's editions with this many tracks, official ones first, without the one held already. Each costs a request,
   * and editions with as many tracks are mostly the same, so only a few are read.
   */
  async *editions(
    mbid: string,
    count: number,
    held: string,
    signal?: AbortSignal,
  ): AsyncGenerator<{ mbid: string; tracks: Track[] }> {
    const fit = (await this.#editions(mbid, signal))
      .filter((e) => e.tracks === count && e.mbid !== held)
      .sort((a, b) => Number(b.official) - Number(a.official));
    for (const edition of fit.slice(0, maxEditions)) {
      const tracks = await this.#tracks(edition.mbid, signal);
      if (tracks) yield { mbid: edition.mbid, tracks };
    }
  }

  /** The album with its tracks. Its `mbid` can differ from the one asked for, when MusicBrainz joined two entries. */
  async album(mbid: string): Promise<FullAlbum> {
    const album = albumOf(
      await this.#get(`release-group/${mbid}`, { inc: "artist-credits" }),
    );
    if (!album)
      throw new MetadataError(
        "unavailable",
        "MusicBrainz sent an answer without the album",
      );
    const edition = pickEdition(await this.#editions(album.mbid));
    if (!edition)
      throw new MetadataError(
        "not_found",
        "MusicBrainz has no track list for this album",
      );
    const tracks = await this.#tracks(edition.mbid);
    if (!tracks)
      throw new MetadataError(
        "not_found",
        "MusicBrainz has no track list for this album",
      );
    return { ...album, releaseMbid: edition.mbid, tracks };
  }
}
