/** Where an Album goes, `Artist/Album/01 - Title`, and whether its folder is there already in any spelling. */
import { type Dirent, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { normalize } from "../acquire/names.ts";
import { extension } from "../imports/files.ts";
import { cleanTitle, fit } from "../imports/naming.ts";
import { ofEdition, unaccented } from "./match.ts";

export const audioExts = new Set([
  ".flac",
  ".mp3",
  ".m4a",
  ".ogg",
  ".opus",
  ".wma",
  ".wav",
  ".ape",
  ".wv",
  ".aac",
  ".aif",
  ".aiff",
]);
/** Not .zip: that is how scans of a booklet come. */
const archiveRx = /(\.(rar|7z|r\d{2,})|-missing\.txt)$/i;
/** No real album comes near it, and each file is opened. */
const maxFiles = 1000;

/** The music in a finished download, and whether archives nobody unpacked are left. Links are not followed. */
export function audioIn(source: string): {
  files: string[];
  archives: boolean;
} {
  const files: string[] = [];
  let archives = false;
  // A job of one file can be that file.
  if (statSync(source).isFile())
    return {
      files: audioExts.has(extension(source)) ? [source] : [],
      archives: archiveRx.test(basename(source)),
    };
  const walk = (dir: string, depth: number) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < 5) walk(path, depth + 1);
      } else if (!entry.isFile()) continue;
      else if (archiveRx.test(entry.name)) archives = true;
      else if (audioExts.has(extension(path)) && files.length <= maxFiles)
        files.push(path);
    }
  };
  walk(source, 0);
  return { files: files.sort(), archives };
}

/** A name from outside as one folder or file name. Without a dot in front, which would hide it. */
function nameFor(text: string, reserve = 0): string {
  // oxlint-disable-next-line no-control-regex
  const shown = text.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ");
  const clean = cleanTitle(shown).replace(/^[. ]+/, "");
  return clean ? fit(clean, reserve) : "_";
}

/** `01 - Title.flac`, and with several discs `101 - Title.flac`. */
export function trackName(
  track: { disc: number; number: number; title: string },
  all: { disc: number; number: number }[],
  ext: string,
): string {
  const discs = Math.max(...all.map((t) => t.disc));
  const digits = Math.max(2, ...all.map((t) => String(t.number).length));
  const number = String(track.number).padStart(digits, "0");
  const start = `${discs > 1 ? track.disc : ""}${number} - `;
  return start + nameFor(track.title, start.length + ext.length) + ext;
}

const words = (name: string) => {
  const all = normalize(name.replace(/['’‘`´]/g, "")).split(" ");
  const kept = all.filter((w) => w !== "the" && w !== "and");
  return (kept.length ? kept : all).filter(Boolean);
};
/** "Früh" is "Frueh" on one disk and "Fruh" on the next. */
const spellings = (name: string) => [words(name), words(unaccented(name))];

/** The words after `start`, or null if they do not start so. Spaces do not count: "AB/CD" is filed as "ABCD". */
function after(all: string[], start: string[]): string[] | null {
  const wanted = start.join("");
  let text = "";
  for (
    let i = 0;
    wanted && i < all.length && text.length < wanted.length;
    i++
  ) {
    text += all[i];
    if (text === wanted) return all.slice(i + 1);
  }
  return null;
}

const year = /^(19|20)\d\d$/;
/** Bits and kHz, as in "24-96". */
const rate = /^(1|2|4|16|24|32|44|48|88|96|176|192)$/;
const bracketed = /\[[^\][]*\]|\([^()]*\)|\{[^{}]*\}/g;

/** Whether words only say which edition or format it is: "FLAC 24-96" or "2004 Deluxe Edition", and not "Live". */
const sayFormat = (all: string[]) =>
  all.some(ofEdition) && all.every((w) => ofEdition(w) || rate.test(w));

/** A name without "[FLAC]", "(2004)" and the like. */
const withoutFormat = (name: string) =>
  name.replace(bracketed, (group) => (sayFormat(words(group)) ? " " : group));

/** Whether a folder's words are the title, with at most an edition or format behind it. */
function isTitle(folder: string[], title: string[]): boolean {
  const rest = after(folder, title);
  // A year alone tells "Hits 1999" from "Hits".
  return (
    !!rest &&
    (!rest.length || (sayFormat(rest) && !rest.every((w) => year.test(w))))
  );
}

/** Whether a folder's name is the album's, or that with the artist, the year, the edition or the format added. */
function isAlbum(
  folder: string,
  { artist, title }: NamedAlbum,
  /** Only if the artist is named in front. */
  withArtist = false,
): boolean {
  const titles = [title, withoutFormat(title)].flatMap(spellings);
  const artists = spellings(artist);
  return spellings(withoutFormat(folder)).some((all) => {
    const afterYear = (w: string[]) =>
      w.length > 1 && year.test(w[0]!) ? [w, w.slice(1)] : [w];
    const starts = afterYear(all);
    const afterArtist = starts
      .flatMap((w) => artists.map((a) => after(w, a)))
      .filter((w) => w !== null)
      .flatMap(afterYear);
    return [...(withArtist ? [] : starts), ...afterArtist].some((w) =>
      titles.some((t) => isTitle(w, t)),
    );
  });
}

const foldersIn = (dir: string): string[] => {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => e.isDirectory() || e.isSymbolicLink())
    .map((e) => e.name)
    .filter((name) => !name.startsWith("."));
};

export interface NamedAlbum {
  artist: string;
  title: string;
  year: number | null;
}

/** The names Kestrel gives an Album's folder. */
const ownNames = ({ title, year }: NamedAlbum) => [
  nameFor(title),
  ...(year ? [`${nameFor(title, 7)} (${year})`] : []),
];

function isArtist(folder: string, artist: string): boolean {
  const names = spellings(artist).map((w) => w.join(""));
  return (
    folder === nameFor(artist) ||
    spellings(folder).some((w) => w.length && names.includes(w.join("")))
  );
}

/** The folder that already holds this Album, as far as names say. `others` are the folders of other Albums. */
export function folderOf(
  roots: string[],
  album: NamedAlbum,
  others: ReadonlySet<string>,
): string | null {
  const own = ownNames(album);
  for (const root of roots) {
    for (const top of foldersIn(root)) {
      const path = join(root, top);
      if (isArtist(top, album.artist)) {
        const found = foldersIn(path).find(
          (name) =>
            (own.includes(name) || isAlbum(name, album)) &&
            !others.has(join(path, name)),
        );
        if (found !== undefined) return join(path, found);
      }
      // "Artist - Album" side by side with the artists.
      if (isAlbum(top, album, true) && !others.has(path)) return path;
    }
  }
  return null;
}

/** Where the Album's folder is made: under the artist's folder as it is spelled there, if there is one. */
export function newFolder(
  root: string,
  { artist, title, year }: NamedAlbum,
  taken: (path: string) => boolean,
): string {
  const there = foldersIn(root).find((name) => isArtist(name, artist));
  const parent = join(root, there ?? nameFor(artist));
  const plain = join(parent, nameFor(title));
  // Two albums of an artist can have one name.
  return taken(plain) && year
    ? join(parent, `${nameFor(title, 7)} (${year})`)
    : plain;
}
