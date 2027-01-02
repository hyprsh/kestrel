/**
 * Which downloaded file is which track. The files must fit one edition as a whole: as many as it has tracks, each in its
 * place by its number, its title or the order of the names, and as long as MusicBrainz says.
 */
import { basename, dirname } from "node:path";
import { normalize } from "../acquire/names.ts";
import { stemOf } from "../imports/files.ts";
import type { Track } from "./musicbrainz.ts";

export interface TrackFile {
  path: string;
  lengthMs: number;
  /** From its tags; null or "" when they do not say. */
  disc: number | null;
  number: number | null;
  title: string;
}

/** Two pressings of one song, and two programs that measure it, differ by a few seconds. */
const closeMs = 15_000;
/** As near as the lengths must be when the files have titles and those are not the album's, as with a translation. */
const sameMs = 3_000;

/**
 * When number and length alone tell the discs apart: how near every file must be to its track, and how far off a file must
 * be if two change places. Real files missed by up to 3 seconds, all of a disc the same way.
 */
const aloneMs = 4_000;
const swappedMs = 8_000;

const words = (text: string) => normalize(text.replace(/['’‘`´]/g, ""));

const stem = (file: TrackFile) => words(stemOf(basename(file.path)));

function titled(file: TrackFile, track: Track): boolean {
  const title = words(track.title);
  if (!title) return false;
  return (
    words(file.title) === title || ` ${stem(file)} `.includes(` ${title} `)
  );
}

/** A title without "(Remastered)", "feat. Y" or " - 2011 Remaster" behind it. */
const bare = (title: string) =>
  words(title.replace(/[([].*$| - .*$|\b(feat|ft)\b.*$/i, "")) || words(title);

/** Whether the file's own title is this one: its tag, else the end of its name. */
function named(file: TrackFile, track: Track): boolean {
  const title = words(track.title);
  if (!title) return false;
  const tag = words(file.title);
  return tag ? tag === title : ` ${stem(file)}`.endsWith(` ${title}`);
}

/** The same, with what may be added behind a title left out of both. */
function nearlyNamed(file: TrackFile, track: Track): boolean {
  const title = bare(track.title);
  if (!title) return false;
  if (file.title) return bare(file.title) === title;
  const name = stemOf(basename(file.path)).replace(
    /[([].*$|\b(feat|ft)\b.*$/i,
    "",
  );
  return ` ${words(name)}`.endsWith(` ${title}`);
}

/** The tracks whose title a file has; those with nearly its title only when none has it. */
function titlesOf(file: TrackFile, tracks: Track[]): Track[] {
  const same = tracks.filter((t) => named(file, t));
  return same.length ? same : tracks.filter((t) => nearlyNamed(file, t));
}

/** Whether a file has any title at all, and not just a number or "B1". */
const hasTitle = (file: TrackFile) =>
  /\p{L}{3}/u.test((words(file.title) || stem(file)).replace(/^track\b/, ""));

/** Whether files and tracks, put side by side, are the same album. `numbered`: numbers put them there. */
function fits(files: TrackFile[], tracks: Track[], numbered: boolean): boolean {
  const right = tracks.filter((track, i) => titled(files[i]!, track)).length;
  const foreign =
    right * 2 < tracks.length &&
    files.filter(hasTitle).length * 2 >= tracks.length;
  const near = foreign ? sameMs : closeMs;
  let other = 0;
  let shown = 0;
  for (const [i, track] of tracks.entries()) {
    const file = files[i]!;
    const isTitled = titled(file, track);
    // It says it is another track of the album: the order is that of another edition.
    if (
      !isTitled &&
      (tracks.some((t) => named(file, t)) ||
        (!nearlyNamed(file, track) && tracks.some((t) => nearlyNamed(file, t))))
    )
      return false;
    const close =
      track.lengthMs !== null &&
      Math.abs(track.lengthMs - file.lengthMs) <= near;
    if (close || isTitled) shown++;
    if (close) continue;
    if (track.lengthMs === null) {
      if (!isTitled && !numbered) return false;
    } else if (!isTitled) return false;
    else other++;
  }
  // A last track with a hidden song after it is another length on each edition. More than that is another recording.
  const mayDiffer = tracks.length < 3 ? 0 : Math.ceil(tracks.length / 10);
  return other <= mayDiffer && shown * 2 >= tracks.length;
}

interface Place {
  disc: number | null;
  number: number;
}

const byTags = ({ disc, number }: TrackFile): Place | null =>
  number ? { disc, number } : null;

/** The 2 of a folder "CD2". */
const folderDisc = (file: TrackFile) =>
  /(?:cd|dis[ck])[\W_]{0,3}(\d{1,2})(?!\d)/i.exec(
    basename(dirname(file.path)),
  )?.[1];

/** "01 - Title", "1-01 Title", "101 - Title" (disc 1) or "01" in a folder "CD2". */
function byName(file: TrackFile): Place | null {
  const match = /^(?:(\d{1,2})[-.](?=\d))?(\d{1,3})(?!\d)/.exec(
    basename(file.path),
  );
  if (!match) return null;
  const number = Number(match[2]);
  const disc = match[1] ?? folderDisc(file);
  if (disc) return { disc: Number(disc), number };
  return number > 100
    ? { disc: Math.floor(number / 100), number: number % 100 }
    : { disc: null, number };
}

function placed(
  files: TrackFile[],
  tracks: Track[],
  placeOf: (file: TrackFile) => Place | null,
): TrackFile[] | null {
  const out: TrackFile[] = [];
  const discs = tracks.at(-1)!.disc;
  for (const file of files) {
    const place = placeOf(file);
    if (!place) return null;
    // Without a disc, the numbers of several discs may run on.
    const at =
      place.disc === null && discs > 1
        ? place.number - 1
        : tracks.findIndex(
            (t) =>
              t.number === place.number &&
              (discs === 1 || t.disc === place.disc),
          );
    if (at < 0 || at >= tracks.length || out[at]) return null;
    out[at] = file;
  }
  return out;
}

function byTitles(files: TrackFile[], tracks: Track[]): TrackFile[] | null {
  const left = new Set(files);
  const out: TrackFile[] = [];
  for (const track of tracks) {
    const same = [...left].filter((f) => named(f, track));
    if (same.length !== 1) return null;
    left.delete(same[0]!);
    out.push(same[0]!);
  }
  return out;
}

/**
 * Discs thrown together: every number is there once for each disc that has it, and nothing says which file is from which.
 * The lengths decide, if one way to share the files out has every file as long as its track and no other comes near. The titles cannot be
 * right for all of them, but none may speak against it.
 */
function mixed(
  files: TrackFile[],
  tracks: Track[],
  placeOf: (file: TrackFile) => Place | null,
): TrackFile[] | null {
  const places = files.map(placeOf);
  const nameDisc = (file: TrackFile, i: number) => {
    const name = byName(file);
    // In "01-10 Apples" the 10 is no track, and so the 01 no disc.
    return name?.number === places[i]?.number ? name?.disc : null;
  };
  /** "CD2-01 Title". */
  const prefix = (file: TrackFile) =>
    /(?<![a-z\d])(?:cd|dis[ck])[\W_]{0,3}(\d{1,2})(?![a-z\d])/i.exec(
      basename(file.path),
    )?.[1];
  const tellsApart = (discOf: (file: TrackFile, i: number) => unknown) =>
    new Set(files.map((f, i) => discOf(f, i) ?? null)).size > 1;
  if (
    tracks.at(-1)!.disc === 1 ||
    [(f: TrackFile) => f.disc, folderDisc, nameDisc, prefix].some(tellsApart)
  )
    return null;
  const out: TrackFile[] = [];
  for (const number of new Set(tracks.map((t) => t.number))) {
    const of = tracks
      .flatMap(({ lengthMs, ...t }, at) =>
        t.number === number && lengthMs !== null ? [{ at, lengthMs }] : [],
      )
      .sort((a, b) => a.lengthMs - b.lengthMs);
    const own = files
      .filter((_, i) => places[i]?.number === number)
      .sort((a, b) => a.lengthMs - b.lengthMs);
    if (own.length !== of.length) return null;
    const near = (file: number, track: number, ms: number) =>
      Math.abs(own[file]!.lengthMs - of[track]!.lengthMs) <= ms;
    for (const [i, { at }] of of.entries()) {
      if (!near(i, i, aloneMs)) return null;
      // In the order of their lengths, any other way to share them out would let two neighbours change places.
      if (i && near(i, i - 1, swappedMs) && near(i - 1, i, swappedMs))
        return null;
      out[at] = own[i]!;
    }
  }
  // A track without a length has no file, and its number is one short.
  if (Object.keys(out).length !== tracks.length) return null;
  /** "Jamming" on every file of a number: one of them can be "Jamming (Remix)", though "Jamming" is a track elsewhere. */
  const plain = (file: TrackFile, i: number) =>
    words(file.title) !== "" &&
    words(file.title) === bare(file.title) &&
    tracks.filter((t) => t.number === tracks[i]!.number).length > 1 &&
    out.every(
      (f, j) =>
        tracks[j]!.number !== tracks[i]!.number ||
        words(f.title) === words(file.title),
    );
  const titles = out.map((file, i) =>
    plain(file, i)
      ? tracks.filter((t) => named(file, t) || nearlyNamed(file, t))
      : titlesOf(file, tracks),
  );
  // A file may have the title of the same number on another disc, if the file there has it too.
  return tracks.every(
    (track, i) =>
      !titles[i]!.length ||
      titles[i]!.includes(track) ||
      titles[i]!.some(
        (t) =>
          t.number === track.number && titles[tracks.indexOf(t)]!.includes(t),
      ),
  )
    ? out
    : null;
}

const natural = new Intl.Collator("en", { numeric: true });

/** The files in the order of the tracks, or null when they are not this edition. */
export function matchTracks(
  files: TrackFile[],
  tracks: Track[],
): TrackFile[] | null {
  if (!tracks.length || files.length !== tracks.length) return null;
  const numbered = [
    placed(files, tracks, byTags),
    placed(files, tracks, byName),
  ].find((order) => order && fits(order, tracks, true));
  if (numbered) return numbered;
  return (
    [
      byTitles(files, tracks),
      files.toSorted((a, b) => natural.compare(a.path, b.path)),
    ].find((order) => order && fits(order, tracks, false)) ?? null
  );
}

/** The same for discs thrown together. It trusts the titles less, so it comes after every edition failed the other way. */
export function matchMixed(
  files: TrackFile[],
  tracks: Track[],
): TrackFile[] | null {
  if (!tracks.length || files.length !== tracks.length) return null;
  return mixed(files, tracks, byTags) ?? mixed(files, tracks, byName);
}

export interface Compared {
  /** Each file in its order, with what is wrong with it: another length, or no track of this album. */
  tracks: {
    title: string;
    lengthMs: number;
    problem: "length" | "other" | null;
    /** How long the album's track is, for another length. */
    expectedMs: number | null;
  }[];
  /** The album's tracks that no file is. */
  missing: Track[];
}

/** What a person is shown of files that do not fit: which track each is by its title. It does not decide anything. */
export function compare(files: TrackFile[], tracks: Track[]): Compared {
  const left = new Set(tracks);
  const off = (file: TrackFile, track: Track) =>
    track.lengthMs === null ? 0 : Math.abs(track.lengthMs - file.lengthMs);
  const out = files.map((file) => {
    const track = titlesOf(file, [...left]).sort(
      (a, b) => off(file, a) - off(file, b),
    )[0];
    if (track) left.delete(track);
    const wrong = track && off(file, track) > closeMs;
    return {
      title: file.title,
      lengthMs: file.lengthMs,
      problem: !track ? ("other" as const) : wrong ? ("length" as const) : null,
      expectedMs: wrong ? track.lengthMs : null,
    };
  });
  return { tracks: out, missing: [...left] };
}
