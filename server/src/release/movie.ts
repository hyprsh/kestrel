// The parts of parsing both kinds share, and Movie names.
import { parseLanguages } from "./language.ts";
import { re, res } from "./patterns.ts";
import {
  isMovieExt,
  parseQuality,
  parseQualityName,
  pathExtension,
} from "./quality.ts";
import type { Match } from "./rx.ts";
import type { ParsedRelease } from "./types.ts";

/**
 * RegExp cannot be interrupted and names come from indexers, so a longer one is
 * not parsed at all. File and release names stay under 255.
 */
export const MAX_NAME_LENGTH = 512;
export const tooLong = (name: string) => name.length > MAX_NAME_LENGTH;

export const isBlank = (s: string) => s.trim() === "";
export const isInt = (s: string) =>
  /^\s*[+-]?\d+\s*$/.test(s) && Math.abs(Number(s)) <= 0x7fffffff;
export const hasLetterOrDigit = (s: string) => /[\p{L}\p{Nd}]/u.test(s);

export function stripExtension(
  title: string,
  isMedia: (e: string) => boolean,
): string {
  const dot = title.lastIndexOf(".");
  if (dot < 0 || !/^\.[a-zA-Z0-9]{2,4}$/.test(title.slice(dot))) return title;
  const ext = title.slice(dot).toLowerCase();
  return isMedia(ext) || ext === ".par2" || ext === ".nzb"
    ? title.slice(0, dot)
    : title;
}
const removeExtension = (t: string) => stripExtension(t, isMovieExt);

export const lastGroup = (ms: Match[], name: string) =>
  ms.at(-1)?.group(name) ?? "";

export function releaseGroup(input: string): string {
  let title = removeExtension(input.trim());
  title = re.websitePrefixRegex.replace(title, "");
  title = re.cleanTorrentSuffixRegex.replace(title, "");
  const anime = re.animeReleaseGroupRegex.match(title);
  if (anime) return anime.group("subgroup") ?? "";
  title = re.cleanReleaseGroupRegex.replace(title, "");
  for (const r of [
    re.exceptionReleaseGroupRegex,
    re.exceptionReleaseGroupRegexExact,
  ]) {
    const ms = r.matchAll(title);
    if (ms.length) return lastGroup(ms, "releasegroup");
  }
  const ms = re.releaseGroupRegex.matchAll(title);
  if (!ms.length) return "";
  const g = lastGroup(ms, "releasegroup");
  return isInt(g) || re.invalidReleaseGroupRegex.isMatch(g) ? "" : g;
}

function hardcodedSubs(title: string): string {
  const last = re.hardcodedSubsRegex.matchAll(title).at(-1);
  if (!last) return "";
  return (
    last.group("hcsub") ??
    (last.group("hc") !== undefined ? "Generic Hardcoded Subs" : "")
  );
}

export function parseMoviePath(path: string): ParsedRelease | null {
  let dir = "";
  let file = path;
  const i = path.lastIndexOf("/");
  if (i >= 0) {
    file = path.slice(i + 1);
    const d = path.slice(0, i).replace(/\/+$/, "");
    dir = d.slice(d.lastIndexOf("/") + 1);
  }
  return (
    parseMovie(file, true) ??
    parseMovie(`${dir} ${file}`, false) ??
    parseMovie(dir + pathExtension(file), false)
  );
}

export function parseMovie(
  originalTitle: string,
  isDir: boolean,
): ParsedRelease | null {
  let title = originalTitle;
  if (tooLong(title) || !validate(title)) return null;
  if (re.reversedTitleRegex.isMatch(title))
    title = "System.Char[]" + title.slice(removeExtension(title).length);

  const releaseTitle = removeExtension(title)
    .replace(/^[-_]+|[-_]+$/g, "")
    .replaceAll("【", "[")
    .replaceAll("】", "]");
  let simpleTitle = re.simpleTitleRegex.replace(releaseTitle, "");
  simpleTitle = re.websitePrefixRegex.replace(simpleTitle, "");
  simpleTitle = re.websitePostfixRegex.replace(simpleTitle, "");
  simpleTitle = re.cleanTorrentSuffixRegex.replace(simpleTitle, "");
  simpleTitle = re.cleanQualityBracketsRegex.replaceFunc(simpleTitle, (m) =>
    parseQualityName("movie", m.value).quality.name !== "Unknown"
      ? ""
      : m.value,
  );

  const regexes = isDir
    ? [...res.reportMovieTitleRegex, ...res.reportMovieTitleFolderRegex]
    : res.reportMovieTitleRegex;
  for (const r of regexes) {
    const match = r.match(simpleTitle);
    if (!match) continue;
    const parsed = movieMatch(match);
    if (!parsed) continue;

    let simple = re.simpleReleaseTitleRegex.replace(releaseTitle, "");
    const titleCapture = match.captures("title").at(-1);
    const replaced = titleCapture ? titleCapture.value : parsed.titles[0]!;
    if (!isBlank(replaced)) {
      const placeholder = replaced.includes(".") ? "A.Movie" : "A Movie";
      if (titleCapture) {
        const end = titleCapture.index + titleCapture.length;
        if (end > simple.length) return null;
        simple =
          simple.slice(0, titleCapture.index) + placeholder + simple.slice(end);
      } else simple = simple.replaceAll(replaced, () => placeholder);
    }

    let group = releaseGroup(simple);
    const sub = match.group("subgroup");
    if (sub !== undefined && !isBlank(sub)) group = sub;
    const languageTitle = isBlank(group)
      ? simple
      : simple.replaceAll(group, "RlsGrp");

    const out: ParsedRelease = {
      kind: "movie",
      titles: parsed.titles,
      year: parsed.year,
      edition: parsed.edition || edition(simple),
      releaseGroup: group,
      hardcodedSubs: hardcodedSubs(title),
      languages: parseLanguages(languageTitle),
      quality: parseQuality("movie", title),
      originalTitle,
      releaseTitle,
      simpleReleaseTitle: simple,
    };
    const hash = match.group("hash")?.replace(/^[[\]]+|[[\]]+$/g, "");
    if (hash !== undefined && hash !== "1280x720") out.releaseHash = hash;
    const imdb = re.reportImdbID.match(simple)?.group("imdbid");
    if (imdb && (imdb.length === 9 || imdb.length === 10)) out.imdbId = imdb;
    const tmdb = re.reportTmdbID.match(simple)?.group("tmdbid");
    if (tmdb && isInt(tmdb)) out.tmdbId = Number(tmdb);
    const part = re.multiPartRegex.match(releaseTitle)?.group("part");
    if (part && isInt(part)) out.part = Number(part);
    return out;
  }
  return null;
}

const edition = (s: string) => {
  const v = re.reportEditionRegex.match(s)?.group("edition");
  return v !== undefined && !isBlank(v) ? v.replaceAll(".", " ") : "";
};

function movieMatch(
  match: Match,
): { titles: string[]; year: number; edition: string } | null {
  const raw = match.group("title");
  if (raw === undefined || raw === "(") return null;
  let movie = raw.replaceAll("_", " ");
  movie = re.normalizeAlternativeTitleRegex.replace(movie, " AKA ");
  movie = re.requestInfoRegex.replace(movie, "").replace(/^ +| +$/g, "");

  const parts = movie.split(".");
  let name = "";
  let acronym = false;
  parts.forEach((part, n) => {
    const next = parts[n + 1] ?? "";
    const low = part.toLowerCase();
    if (
      (part.length === 1 &&
        low !== "a" &&
        !isInt(part) &&
        (acronym || n < parts.length - 1) &&
        (acronym || next.length !== 1 || !isInt(next))) ||
      (low === "a" && (acronym || next.length === 1)) ||
      low === "dr"
    ) {
      name += part + ".";
      acronym = true;
    } else {
      if (acronym) name += " ";
      acronym = false;
      name += part + " ";
    }
  });
  movie = name.replace(/^ +| +$/g, "");

  const y = match.group("year");
  const titles = [movie];
  const unbracketed = re.bracketedAlternativeTitleRegex.replace(
    movie,
    "$1 AKA $2",
  );
  for (const alt of re.alternativeTitleRegex.split(unbracketed))
    if (!isBlank(alt) && alt !== movie) titles.push(alt);
  return {
    titles,
    year: y !== undefined && isInt(y) ? Number(y) : 0,
    edition: match.group("edition")?.replaceAll(".", " ") ?? "",
  };
}

function validate(title: string): boolean {
  const low = title.toLowerCase();
  if (low.includes("password") && low.includes("yenc")) return false;
  if (!hasLetterOrDigit(title)) return false;
  const bare = removeExtension(title);
  return !res.rejectHashedReleasesRegex.some((r) => r.isMatch(bare));
}
