/**
 * Whether a Release is an Album, and how good its files are, read from its name. The artist and album are known, so they
 * are looked for in the name instead of being read out of it. Names come from outside: nothing over MAX_NAME_LENGTH is
 * read, and no pattern here can backtrack.
 */
import { normalize } from "../acquire/names.ts";
import { MAX_NAME_LENGTH } from "../release/index.ts";

/** Best first. `unknown`: the name does not say. `low`: an MP3 below 320 kbit/s that is not V0. */
export const qualities = ["flac", "flac24", "mp3", "unknown", "low"] as const;
export type Quality = (typeof qualities)[number];

export interface WantedAlbum {
  artist: string;
  title: string;
  /** MusicBrainz's words, such as "EP". */
  type: string;
  tracks: { lengthMs: number | null }[];
}

export interface Offered {
  title: string;
  size: number;
  categories: number[];
}

export interface Match {
  quality: Quality;
  /** Words in the name that are neither the album's nor known, such as "live" or "remixed": it may be another album. */
  extra: string;
}

export const mp3Category = 3010;
export const losslessCategory = 3040;

const apostrophes = /['’‘`´]/g;
/** Words left out of both sides: one name has them, the next does not. */
const small = new Set(["the", "and"]);
const split = (text: string) => text.split(" ").filter(Boolean);
const allWords = (text: string) =>
  split(normalize(text.replace(apostrophes, "")));
const isSmall = (w: string) => small.has(w);
/** As written in names that only drop accents: "Früh" is "Fruh" there, and "Frueh" in others. */
export const unaccented = (text: string) =>
  text
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .replace(/[łŁđĐ]/g, (c) => ({ ł: "l", Ł: "L", đ: "d", Đ: "D" })[c]!);

const various = /^(va|various|various artists)$/i;
const between = / ?[&+;] ?|, | \/ | (?:and|feat|featuring|with)\b/i;

/** "AC/DC" is "ACDC" in some names. */
const joined = (name: string) => name.replace(/(?<=\S)[./-](?=\S)/g, "");
/** "S.C.I.E.N.C.E." is "SCIENCE" in some names. */
const undotted = (title: string) => title.replace(/(?<=\S)\.(?=\S)/g, "");

const firstOf = (artist: string) =>
  artist.split(between, 1)[0]!.trim() || artist;

/** What a name can call the artist: all of it, or only who comes first ("X" of "X & The Y"). */
function artistNames(artist: string): string[] {
  if (various.test(artist.trim()))
    return ["VA", "Various Artists", "Various", "Diverse Artiesten"];
  return [...new Set([artist, joined(artist), firstOf(artist)])];
}

/** Without a subtitle or what is in brackets. */
export const shortOf = (title: string) =>
  title.split(/[([]|: | - /, 1)[0]!.trim() || title;

/** What a name can call the album: its title, or that without a subtitle or what is in brackets. */
const albumNames = (title: string) =>
  [title, shortOf(title)].flatMap((t) => [t, undotted(t)]);

/** Each name's words, longest first. A name of signs alone, such as "÷", has none and is found anywhere. */
function spellings(names: string[], keepSmall: boolean): string[][] {
  const found = names
    .flatMap((name) => [allWords(name), allWords(unaccented(name))])
    .map((w) => (keepSmall ? w : w.filter((x) => !isSmall(x))))
    .filter((w) => w.length)
    .sort((a, b) => b.length - a.length);
  return found.length ? found : [[]];
}

/**
 * What to ask an indexer, one after the other: who comes first and the album's short title, without punctuation. A word
 * with an apostrophe is left out if others remain, because names spell it in three ways.
 */
export function searchTexts(album: WantedAlbum): string[] {
  const artist = firstOf(album.artist);
  const title = shortOf(album.title);
  const texts = [
    textFor(artist, title),
    textFor(joined(artist), undotted(title)),
  ];
  return [...new Set([...texts, ...texts.map(unaccented)])].filter(Boolean);
}

function textFor(artist: string, title: string): string {
  const all = [
    ...(various.test(artist.trim()) ? [] : artist.split(/\s+/)),
    ...title.split(/\s+/),
  ];
  const safe = all.filter((w) => w.search(apostrophes) < 0);
  return (safe.length > 1 ? safe : all)
    .join(" ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const year = /^(19|20)\d\d$/;
// Where the album's name ends and what the files are begins.
const technical =
  /^(\d{0,3}(cd|lp|dvd|sacd)|cdr?|web|vinyl|vinylrip|tape|flac|mp3|wav|wavpack|alac|dsd|sacd|lossless|dts[a-z]*|hdtracks|hires|\d{2}bits?|\d{2,3}k?hz|\d{2,3}kbps|cbr|vbr|v0|v2|320|2496|24192)$/;
const single = /^(single|cds|cdm|maxi)$/;
// Words that name an edition of the same album.
const edition = new Set(
  (
    "deluxe edition version remaster remastered remasterd reissue anniversary expanded extended bonus track tracks limited " +
    "special digital super original album lp cd retail explicit clean repack proper real rerip int internal read nfo readnfo " +
    "box set boxset japan japanese jp eu us usa uk german import promo advance full new mono stereo mqa hi res bit khz rip " +
    "part rar par2 nzb sfv m3u yenc"
  ).split(" "),
);
const ordinal = /^\d+(st|nd|rd|th)$/;
// Words that make another album of it, wherever they stand.
const another =
  /^(live|unplugged|acoustic|instrumentals?|karaoke|tribute|demos?|remix(es|ed)?|(vol|volume|pt)\d*)$/;
// Catalogue and bar code numbers, but not "300", "Vol2" or one disc of several.
const catalogue = /^(?=.*\d)[a-z\d]{3,}$/;
const counted = /^(\d{1,3}|(cd|disc|disk|vol|volume|pt|part)\d+)$/;
/** One disc of several, such as "CD1", "Disc 1" or "1 of 2", at `i`. But "CD 16 44" is a sample rate. */
const ofDiscs = (words: string[], i: number) =>
  /^(cd|dis[ck])\d{1,2}$/.test(words[i]!) ||
  /^(cd 0?\d|dis[ck] \d{1,2}|\d{1,2} of \d{1,2})( |$)/.test(
    words.slice(i, i + 3).join(" "),
  );
const ignorable = (w: string) =>
  edition.has(w) ||
  ordinal.test(w) ||
  year.test(w) ||
  (catalogue.test(w) && !counted.test(w));

/** Whether a word of a name says which edition or format it is, and not which album. */
export const ofEdition = (w: string) => ignorable(w) || technical.test(w);

/** Whether `part` stands in `all` at `at`. */
const standsAt = (all: string[], part: string[], at: number) =>
  part.every((word, i) => all[at + i] === word);

/** Without what is no part of the name: site tags, file counters and endings, quotes and leftover HTML. */
const clean = (name: string) =>
  name
    .replace(/&#?0?39;/g, "")
    .replace(/&(#?\d{1,4}|[a-z]{2,5});/gi, " ")
    .replace(/<[^<>]*>/g, " ")
    .replace(/[[(][^\])[(]*\.(com|info|net|org)[^\])[(]*[\])]/gi, " ")
    .replace(/\b(24|32)[-. ](44|48|88|96|176|192|384)\b/g, " $1bit ")
    .replace(/\.part\d+\.rar|\.vol\d+[+-]\d+\.par2/gi, " ")
    .replace(/[[(]\d{1,4}\/\d{1,4}[\])]/g, " ")
    .replace(/^\W*\(?discography\)?\W/i, " ")
    .replace(/["“”]/g, " ");

/** Without the group at the end: "-2004-GRP". In "-2004-CD2" that is no group. */
const ungrouped = (name: string) =>
  name.replace(/(-(?:19|20)\d\d)-([^-]*)$/, (all, year, group) => {
    const words = allWords(group);
    return words.some((_, i) => ofDiscs(words, i)) ? all : year;
  });

/**
 * Whether the title says something in its subtitle or brackets that makes it another album than its short title, and the
 * name lacks it: "Boats (Live)", "Boats: Volume 2", "Boats (Ann's Version)".
 */
function lacks(title: string, name: string[]): boolean {
  const short = new Set(allWords(shortOf(title)));
  const all = allWords(title);
  const gone = all.filter(
    (w) => !short.has(w) && !edition.has(w) && !name.includes(w),
  );
  return (
    gone.some((w) => another.test(w) || counted.test(w)) ||
    (gone.length > 0 && all.at(-1) === "version")
  );
}

/** The words after the album's name, or null when the name holds no such album by this artist. */
function restOf(
  name: string[],
  artists: string[][],
  albums: string[][],
): { before: string[]; after: string[] } | null {
  const ofArtist = new Set(artists.flat());
  for (let start = 0; start < name.length; start++) {
    const artist = artists.find((a) => standsAt(name, a, start));
    if (!artist) continue;
    // A year, or the artist's name once more or in full, may come between.
    for (let at = start + artist.length; at < name.length; at++) {
      const album = albums.find((a) => standsAt(name, a, at));
      if (album)
        return {
          before: name.slice(0, start),
          after: name.slice(at + album.length),
        };
      if (!year.test(name[at]!) && !ofArtist.has(name[at]!)) break;
    }
  }
  return null;
}

const minute = 60_000;
/** What a track of unknown length is taken for. */
const usualTrack = 3 * minute;
// The least an album takes up, in bytes per minute: quiet FLAC, the same in 24 bits, and MP3 of 96 or 64 kbit/s. Less is
// a single track or a piece of a post that the indexer lists on its own.
const leastPerMinute: Record<Quality, number> = {
  flac: 2_000_000,
  flac24: 4_000_000,
  mp3: 700_000,
  unknown: 400_000,
  low: 400_000,
};

function qualityOf(name: string, categories: number[]): Quality {
  const text = name.toLowerCase().replace(/[._]/g, " ");
  const mp3 = /\bmp3|\b(320|256|192|128) ?k(?!hz)|\bv[02]\b/.test(text);
  const named = /flac|wavpack|\balac\b|lossless|\bwav\b/.test(text);
  if (!named && !/\bmp3/.test(text) && /\b(aac|m4a|ogg|opus|wma)\b/.test(text))
    return "unknown";
  if (named || (!mp3 && categories.includes(losslessCategory))) {
    // Surround rips of discs: not what a music player expects.
    if (/\bdts|\bdsd|\bdvda\b/.test(text) && !text.includes("flac"))
      return "unknown";
    return /\b(24|32) ?-?bit|\b(24|32)[ -](44|48|88|96|176|192|352|384)|\b24(44|48|88|96|176|192)\b|hi-?res|hdtracks/.test(
      text,
    )
      ? "flac24"
      : "flac";
  }
  if (/\b320\b|\bv0\b/.test(text)) return "mp3";
  if (
    /\b(256|192|160|128|64) ?k(?!hz)|\bv[1-9]\b|\[(256|192|160|128)\]/.test(
      text,
    )
  )
    return "low";
  return "unknown";
}

/** null when the Release is not the Album, or only a track or a piece of it. */
export function matchAlbum(album: WantedAlbum, offered: Offered): Match | null {
  if (offered.title.length > MAX_NAME_LENGTH) return null;
  // "The The" is made of them.
  const keepSmall = [firstOf(album.artist), shortOf(album.title)].some((n) =>
    allWords(n).every(isSmall),
  );
  const artists = spellings(artistNames(album.artist), keepSmall);
  const albums = spellings(albumNames(album.title), keepSmall);
  if (!artists[0]!.length && !albums[0]!.length) return null;
  const read = (name: string) => {
    const all = allWords(name);
    return restOf(
      keepSmall ? all : all.filter((w) => !isSmall(w)),
      artists,
      albums,
    );
  };
  // In "Artist-2004-Album" what looks like the group is the album.
  const name = clean(offered.title);
  const rest = read(ungrouped(name)) ?? read(name);
  if (!rest || lacks(album.title, allWords(name))) return null;
  if (rest.after.some((w) => single.test(w))) return null;

  const quality = qualityOf(offered.title, offered.categories);
  const length = album.tracks.reduce(
    (sum, t) => sum + (t.lengthMs ?? usualTrack),
    0,
  );
  const least = (length / minute) * leastPerMinute[quality];
  if (offered.size > 0 && offered.size < least) return null;

  const ofAlbum = new Set(albums.flat());
  const ofArtist = new Set(artists.flat());
  const isEp = /\bEP\b/.test(album.type);
  const end = rest.after.findIndex((w) => technical.test(w));
  const upTo = end < 0 ? rest.after.length : end;
  const extra = [
    ...rest.before.filter((w) => !ignorable(w)),
    ...rest.after.filter((w, i) => {
      if (w === "ep") return !isEp;
      if (ofDiscs(rest.after, i)) return true;
      return another.test(w) || (i < upTo && !ignorable(w) && !ofArtist.has(w));
    }),
  ].filter((w) => !ofAlbum.has(w) && !isSmall(w));
  return { quality, extra: extra.join(" ") };
}
