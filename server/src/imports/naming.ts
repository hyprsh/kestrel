// The fixed naming scheme: the folder and file names of what Kestrel imports, built from parsed and probed facts.
import type { Info } from "../probe/probe.ts";
import { normalizeLanguage } from "../probe/probe.ts";
import type { ParsedRelease, QualityModel } from "../release/types.ts";
import { isKnown, languageName } from "./languages.ts";

/** The longest file or folder name the scheme makes. */
const maxNameBytes = 255;

export class NamingError extends Error {
  override name = "NamingError";
}

/** What the names need to know about a Title. */
export interface NamedTitle {
  /** The English title, else the original one. */
  name: string;
  year: number | null;
  /** The folder tags: a Movie's is TMDB's, a Series' TheTVDB's. */
  tmdbId?: number | null;
  tvdbId?: number | null;
  /** Canonical code; "" when unknown. */
  originalLanguage: string;
}

export interface FileFacts {
  release: ParsedRelease;
  probe: Info;
  /** The canonical codes the file's audio is known to carry. */
  languages: string[];
  /** The household's Primary Language, a canonical code. */
  primary: string;
}

/** The episode or range of episodes in one Series file. Specials are season 0. */
export interface Episodes {
  season: number;
  first: number;
  last: number;
}

const bytes = (s: string) => Buffer.byteLength(s);
const stripIllegal = (s: string) => s.replace(/[\\/*?"<>|\x00]/g, "");
const bracket = (s: string) => (s ? `[${s}]` : "");
const yearPart = (year: number | null) =>
  year && year > 0 ? ` (${year})` : "";
const two = (n: number) => String(n).padStart(2, "0");

/** The Smart colon replacement, without the characters no file system takes and without trailing dots and spaces. */
export const cleanTitle = (title: string) =>
  stripIllegal(title.replaceAll(": ", " - ").replaceAll(":", "-")).replace(
    /[. ]+$/,
    "",
  );

/** Trims on a word boundary so that the title plus `reserve` bytes fits. Characters are kept whole. */
export function fit(title: string, reserve: number): string {
  const budget = maxNameBytes - reserve;
  if (bytes(title) <= budget) return title;
  let head = "";
  for (const char of title) {
    if (bytes(head + char) > budget) break;
    head += char;
  }
  const space = head.lastIndexOf(" ");
  if (space > 0) head = head.slice(0, space);
  head = head.replace(/[. ]+$/, "");
  if (!head) throw new NamingError("name does not fit in 255 bytes");
  return head;
}

// The title is trimmed for the folder (tail alone) first, so a file keeps the folder's title whenever its whole name fits.
function nameOf(title: string, tail: string, suffix: string): string {
  const clean = cleanTitle(title);
  if (!clean) throw new NamingError("title has no name");
  const folder = fit(clean, bytes(tail));
  if (bytes(folder + tail + suffix) <= maxNameBytes)
    return folder + tail + suffix;
  return fit(clean, bytes(tail + suffix)) + tail + suffix;
}

function idTag(kind: "tmdb" | "tvdb", id: number | null | undefined): string {
  if (!id || id <= 0)
    throw new NamingError("title has no provider id for its folder tag");
  return ` {${kind}-${id}}`;
}

/** `Title (Year) {tmdb-N}` */
export const movieFolder = (t: NamedTitle) =>
  nameOf(t.name, yearPart(t.year) + idTag("tmdb", t.tmdbId), "");

/** `Title (Year) {tvdb-N}` */
export const seriesFolder = (t: NamedTitle) =>
  nameOf(t.name, yearPart(t.year) + idTag("tvdb", t.tvdbId), "");

export const seasonFolder = (season: number) =>
  season === 0 ? "Specials" : `Season ${two(season)}`;

/** `Title (Year) {tmdb-N} - [Quality]…-GROUP.ext`: it starts with the folder's name, so media servers group the files. */
export const movieFileName = (t: NamedTitle, facts: FileFacts, ext: string) =>
  fileName(t, yearPart(t.year) + idTag("tmdb", t.tmdbId), facts, ext);

/** `Title (Year) - S01E01 - [Quality]…`. Episode titles are left out, so TheTVDB edits never rename a file. */
export function episodeFileName(
  t: NamedTitle,
  { season, first, last }: Episodes,
  facts: FileFacts,
  ext: string,
): string {
  if (first < 1 || last < first || season < 0)
    throw new NamingError("episode range is invalid");
  const code = ` - S${two(season)}E${two(first)}${last > first ? `-E${two(last)}` : ""}`;
  return fileName(t, yearPart(t.year) + code, facts, ext);
}

function fileName(
  t: NamedTitle,
  tail: string,
  facts: FileFacts,
  ext: string,
): string {
  if (!ext.startsWith("."))
    throw new NamingError("file extension must start with a dot");
  const run = brackets(t, facts);
  const group = stripIllegal(facts.release.releaseGroup ?? "").trim();
  return nameOf(
    t.name,
    tail,
    `${run && ` - ${run}`}${group && `-${group}`}${ext}`,
  );
}

// Radarr's order: quality (with Proper or Repack), edition, language, audio, HDR, video codec.
function brackets(
  t: NamedTitle,
  { release, probe, languages, primary }: FileFacts,
): string {
  return [
    qualityBracket(release.quality),
    bracket(stripIllegal(release.edition ?? "").trim()),
    languageTag(
      normalizeLanguage(primary),
      normalizeLanguage(t.originalLanguage),
      languages.map(normalizeLanguage).filter(Boolean),
    ),
    bracket(audio(probe)),
    bracket(probe.hdr),
    bracket(videoCodecs[probe.videoCodec] ?? stripIllegal(probe.videoCodec)),
  ].join("");
}

function qualityBracket({ quality, revision }: QualityModel): string {
  if (!quality.name) return "";
  return `[${quality.name}${revision.isRepack ? " Repack" : revision.version > 1 ? " Proper" : ""}]`;
}

/**
 * The language bracket: the Primary Language ("German DL" when the Original Language is there too), else the Original,
 * else the first known one. "" when no probed language is known.
 */
export function languageTag(
  primary: string,
  original: string,
  probed: string[],
): string {
  const hasPrimary = isKnown(primary) && probed.includes(primary);
  const hasOriginal = isKnown(original) && probed.includes(original);
  if (hasPrimary && hasOriginal && primary !== original) {
    const dual =
      primary === "deu" ? "DL" : primary === "eng" ? "DUAL" : "MULTi";
    return `[${languageName(primary)} ${dual}]`;
  }
  const shown = hasPrimary
    ? primary
    : hasOriginal
      ? original
      : probed.find(isKnown);
  return shown ? `[${languageName(shown)}]` : "";
}

const audioCodecs: Record<string, string> = {
  dts: "DTS",
  eac3: "EAC3",
  ac3: "AC3",
  aac: "AAC",
  truehd: "TrueHD",
  flac: "FLAC",
  opus: "Opus",
  mp3: "MP3",
  vorbis: "Vorbis",
};
const channelLayouts: Record<number, string> = {
  1: "1.0",
  2: "2.0",
  3: "2.1",
  4: "4.0",
  5: "5.0",
  6: "5.1",
  7: "6.1",
  8: "7.1",
};
const videoCodecs: Record<string, string> = {
  h264: "h264",
  hevc: "h265",
  av1: "AV1",
  vp9: "VP9",
  mpeg2video: "MPEG2",
  vc1: "VC1",
};

/** The codec and channel layout of the default audio track, or of the first. */
function audio({ audio }: Info): string {
  const track = audio.find((t) => t.default) ?? audio[0];
  if (!track?.codec) return "";
  const codec = track.codec.startsWith("pcm_")
    ? "PCM"
    : (audioCodecs[track.codec] ?? stripIllegal(track.codec).toUpperCase());
  const layout = channelLayouts[track.channels];
  return layout ? `${codec} ${layout}` : codec;
}

/** `<video name>.<lang>[.forced][.sdh].<ext>`, with `.2`, `.3`, … before the extension while `taken` says so. */
export function subtitleFileName(
  stem: string,
  lang: string,
  forced: boolean,
  sdh: boolean,
  ext: string,
  taken: (name: string) => boolean,
): string {
  if (!ext.startsWith("."))
    throw new NamingError("file extension must start with a dot");
  const base = `${stem}.${normalizeLanguage(lang) || "und"}${forced ? ".forced" : ""}${sdh ? ".sdh" : ""}`;
  let name = base + ext;
  for (let n = 2; taken(name); n++) name = `${base}.${n}${ext}`;
  if (bytes(name) > maxNameBytes)
    throw new NamingError("name does not fit in 255 bytes");
  return name;
}
