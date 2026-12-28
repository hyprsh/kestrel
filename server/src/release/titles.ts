// The forms titles are compared in, and the
// languages a Title's own name accounts for.
import {
  distinct,
  parseLanguages,
  parseLanguagesSeries,
  UNKNOWN,
} from "./language.ts";
import { tooLong } from "./movie.ts";
import { re, res } from "./patterns.ts";
import type { Language, ParsedRelease } from "./types.ts";

const onlyDigits = (s: string) => /^\s*[+-]?\d+\s*$/.test(s);
const removeAccents = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .normalize("NFC");
const UMLAUTS: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "Ae",
  Ö: "Oe",
  Ü: "Ue",
  ß: "ss",
};

/** lower case, no accents, no punctuation and no articles in the middle */
export function cleanMovieTitle(title: string): string {
  if (tooLong(title) || title.trim() === "" || onlyDigits(title)) return title;
  const bare = re.normalizeRegex.replace(title, "").toLowerCase();
  return removeAccents(bare.replace(/[äöüÄÖÜß]/g, (c) => UMLAUTS[c]!));
}

/** cleanMovieTitle for a Series: "3%" becomes "3percent" */
export function cleanSeriesTitle(title: string): string {
  if (tooLong(title) || title.trim() === "" || onlyDigits(title)) return title;
  const spelled = re.percentRegex.replace(title, "percent");
  return removeAccents(
    re.normalizeSeriesRegex.replace(spelled, "").toLowerCase(),
  );
}

const squeeze = (s: string) =>
  re.duplicateSpacesRegex
    .replace(re.punctuationRegex.replace(s, " "), " ")
    .trim()
    .toLowerCase();

const normalizeMovieTitle = (title: string) =>
  squeeze(re.specialEpisodeWordRegex.replace(title, ""));

/** an episode title reduced for comparison with a release's own */
export function normalizeEpisodeTitle(input: string): string {
  if (tooLong(input)) return input;
  let title = input;
  for (const r of res.specialEpisodeTitleRegex) {
    const m = r.match(title);
    if (m) {
      title = m.group("episodetitle") ?? "";
      break;
    }
  }
  return squeeze(re.partRegex.replace(title, ""));
}

/**
 * The release's parsed languages without the ones the Title's own name accounts
 * for, as Radarr and Sonarr do before they score: a Movie called "The German
 * Doctor" does not make its Releases German. For Series the languages come from
 * the titles of the episodes the release covers.
 */
export function withoutTitleLanguages(
  p: ParsedRelease,
  titleName: string,
  episodeTitles: string[],
): Language[] {
  const own = distinct(p.languages);
  if (
    p.languages.length === 0 ||
    (p.languages.length === 1 && p.languages[0]!.id === UNKNOWN.id)
  )
    return own;
  const series = p.kind === "series";
  if (series ? episodeTitles.length === 0 : titleName === "") return own;
  let tokens = series
    ? p.series?.releaseTokens || p.releaseTitle
    : p.simpleReleaseTitle || p.releaseTitle;
  const normalize = series ? normalizeEpisodeTitle : normalizeMovieTitle;
  const read = series ? parseLanguagesSeries : parseLanguages;
  let normalized: string | undefined;
  const remove: Language[] = [];
  for (const name of series ? episodeTitles : [titleName]) {
    if (name === "" || tooLong(name)) continue;
    const named = read(name);
    if (named.includes(UNKNOWN)) continue;
    normalized ??= normalize(tokens);
    const wanted = normalize(name);
    // the index is found in the normalised tokens and applied to the raw ones, as upstream does
    const at = normalized.indexOf(wanted);
    if (at < 0) continue;
    if (at <= tokens.length)
      tokens = tokens.slice(0, at) + tokens.slice(at + wanted.length);
    remove.push(...named);
  }
  if (remove.length === 0) return own;
  const remaining = read(tokens);
  // by id: a parse read back from JSON holds other objects
  const has = (list: Language[], l: Language) =>
    list.some((x) => x.id === l.id);
  const gone = remove.filter((l) => !has(remaining, l));
  return gone.length === 0
    ? own
    : distinct(p.languages.filter((l) => !has(gone, l)));
}
