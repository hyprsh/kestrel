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

/** The file name without its extension, leaving room for `-thumb.jpg` within 255 bytes. */
export function episodeStem(
  channel: string,
  season: number,
  number: number,
  title: string,
  id: string,
): string {
  const head = `${safeName(channel, 80)} - S${two(season)}E${two(number)}`;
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

export const showNfo = (title: string, id: string) =>
  nfo("tvshow", [["title", title]], id);

/** The NFO with those of `fields` it lacks added; what it says already stays. */
export function withMissing(text: string, fields: [string, string][]): string {
  const lines = fields
    .filter(([tag, value]) => value && !new RegExp(`<${tag}>[^<]`).test(text))
    .map(([tag, value]) => `  <${tag}>${xml(value)}</${tag}>\n`);
  const end = text.lastIndexOf("</");
  if (!lines.length || end < 0) return text;
  const rest = text.slice(0, end).replace(/<(plot|aired)\s*\/>\s*/g, "");
  return `${rest}${lines.join("")}${text.slice(end)}`;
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
