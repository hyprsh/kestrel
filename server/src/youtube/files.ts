// The files of a channel's folder: `<Channel>/Season 02/<Channel> - S02E01 - <Title> [<video id>].mp4`, with the NFO
// files media servers read. Titles come from strangers: they are cleaned for names and escaped for XML.
import { Buffer } from "node:buffer";

// What no file system takes, control characters, and the marks that turn a name's direction.
const illegal = /[\\/:*?"<>|\p{Cc}\u202a-\u202e\u2066-\u2069]/gu;

/** A name safe on disk, at most `max` bytes, whole characters kept. */
export function safeName(text: string, max: number): string {
  const clean = text
    .replace(/: /g, " - ")
    .replace(illegal, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  let out = "";
  for (const char of clean) {
    if (Buffer.byteLength(out + char) > max) break;
    out += char;
  }
  return out.replace(/[\s.]+$/, "");
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * In the folder, the file names and the show's title, or a media server takes the channel for a TV series of the same
 * name: Silo searches by the folder and file names when it first sees them, and by the title when it refreshes.
 */
export const marker = " (YouTube)";

/** What a channel's folder and files are called by. */
export const showName = (title: string) => `${safeName(title, 70)}${marker}`;

/** The file name without its extension, leaving room for `-thumb.jpg` within 255 bytes. */
export function episodeStem(
  channel: string,
  season: number,
  number: number,
  title: string,
  id: string,
): string {
  const head = `${showName(channel)} - S${two(season)}E${two(number)}`;
  const tail = id ? ` [${id}]` : "";
  const name = safeName(title, 240 - Buffer.byteLength(head + tail) - 3);
  return `${head}${name ? ` - ${name}` : ""}${tail}`;
}

const xml = (text: string) =>
  text
    // What XML 1.0 cannot hold at all.
    .replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function nfo(root: string, fields: [string, string | number][], id = "") {
  const lines = fields
    .filter(([, value]) => value !== "")
    .map(([tag, value]) => `  <${tag}>${xml(String(value))}</${tag}>`);
  if (id)
    lines.push(
      `  <uniqueid type="youtube" default="true">${xml(id)}</uniqueid>`,
    );
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${root}>\n${lines.join("\n")}\n</${root}>\n`;
}

/** `id` is the channel's, "" for a show that is not a channel. */
export const showNfo = (title: string, id: string) =>
  nfo("tvshow", [["title", `${title}${marker}`]], id);

/** A show's NFO with the marker in its title and without the ids that would tie it to a TV series. */
export const markShowNfo = (text: string) =>
  text
    .replace(/<title>([^<]*)<\/title>/, (all, title: string) =>
      title.endsWith(marker) ? all : `<title>${title}${marker}</title>`,
    )
    .replace(
      /[ \t]*<uniqueid[^>]*type="(tvdb|tmdb|imdb)"[^>]*>[^<]*<\/uniqueid>\n?/gi,
      "",
    )
    .replace(/[ \t]*<(tvdbid|tmdbid|imdbid|imdb_id|id)>[^<]*<\/\1>\n?/g, "");

/** Dates written with a time ("2025-05-29 00:00:00Z") cut to the day, which is all media servers read. */
export const dayDates = (text: string) =>
  text.replace(
    /<(aired|premiered)>\s*(\d{4}-\d{2}-\d{2})[ T][^<]*<\/\1>/g,
    "<$1>$2</$1>",
  );

/** Whether the NFO says something under `tag`, however it is written; `premiered` is a date aired. */
export function hasTag(text: string, tag: string): boolean {
  const found = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(
    text,
  );
  if (found?.[1]?.trim()) return true;
  return tag === "aired" && hasTag(text, "premiered");
}

/** The NFO with those of `fields` it lacks added; what it says already stays. */
export function withMissing(text: string, fields: [string, string][]): string {
  const lacking = fields.filter(([tag, value]) => value && !hasTag(text, tag));
  if (!lacking.length || !text.includes("</")) return text;
  // An empty one of the same name goes, so there are not two.
  let rest = text;
  for (const [tag] of lacking)
    rest = rest.replace(
      new RegExp(`<${tag}\\s*/>\\s*|<${tag}>\\s*</${tag}>\\s*`, "g"),
      "",
    );
  const end = rest.lastIndexOf("</");
  const added = lacking
    .map(([tag, value]) => `  <${tag}>${xml(value)}</${tag}>\n`)
    .join("");
  return `${rest.slice(0, end)}${added}${rest.slice(end)}`;
}

export const seasonNfo = (title: string, season: number) =>
  nfo("season", [
    ["title", title],
    ["seasonnumber", season],
  ]);

export const episodeNfo = (
  episode: {
    title: string;
    show: string;
    season: number;
    number: number;
    description: string;
    aired: string;
  },
  id: string,
) =>
  nfo(
    "episodedetails",
    [
      ["title", episode.title],
      ["showtitle", episode.show],
      ["season", episode.season],
      ["episode", episode.number],
      ["plot", episode.description],
      ["aired", episode.aired],
    ],
    id,
  );

/** The age rating an NFO gives, "" without one. */
export function ratingOf(text: string): string {
  const tags = text.matchAll(
    /<(mpaa|certification)\b[^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/g,
  );
  for (const tag of tags) {
    const value = (tag[2] ?? "").replace(/<!\[CDATA\[|\]\]>/g, "").trim();
    if (value) return value;
  }
  return "";
}

/** A show's NFO with this age rating and no other, or with none for "". */
export function withRating(text: string, rating: string): string {
  const bare = text.replace(
    /[ \t]*<(mpaa|certification)\b[^>]*?(\/>|>[\s\S]*?<\/\1>)\r?\n?/g,
    "",
  );
  return rating
    ? bare.replace(
        /<\/tvshow>/,
        () => `  <mpaa>${xml(rating)}</mpaa>\n</tvshow>`,
      )
    : bare;
}

/** The NFO with this text in its `tag`, where it has one. */
export const withTag = (text: string, tag: string, value: string) =>
  text.replace(
    new RegExp(`<${tag}>[\\s\\S]*?</${tag}>`),
    () => `<${tag}>${xml(value)}</${tag}>`,
  );
