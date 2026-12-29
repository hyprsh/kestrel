// Whether a Series Release is about this Series, beyond its title being one of the Series' names.
import { isDaily } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import { namedEpisodes } from "./named.ts";
import { normalize } from "./names.ts";
import type { Rejection } from "./decide.ts";
import type { Subject } from "./subject.ts";

/** The least similarity (1 is equal) two episode titles need not to count as different. Low on purpose. */
const minTitleSimilarity = 0.5;

/** Letters and digits only, so punctuation, case and spacing do not count. */
const compact = (s: string) => normalize(s).replaceAll(" ", "");

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length]!;
}

/** Equal once compacted, one inside the other (names cut long titles short), or close by edit distance. */
function similar(a: string, b: string): boolean {
  const [short, long] = [compact(a), compact(b)].sort(
    (x, y) => x.length - y.length,
  ) as [string, string];
  if (short === long || (short.length >= 3 && long.includes(short)))
    return true;
  return 1 - distance(short, long) / long.length >= minTitleSimilarity;
}

const tag =
  /^(\d{3,4}[pi]|[48]k|uhd|(19|20)\d\d|web|webdl|webrip|hdtv|pdtv|dsr|bluray|bdrip|brrip|dvdrip|dvd|remux|amzn|nf|dsnp|hmax|atvp|pcok|hulu|max|x26[45]|h26[45]|hevc|avc|xvid|av1|dd|ddp\d*|aac\d*|ac3|dts|atmos|truehd|proper|repack|rerip|internal|real|multi|german|french|italian|spanish|dl|dubbed|subbed|complete|extended|uncut|hdr\d*|dv|sdr|10bit)$/i;

/** The episode title between a single-episode name's numbers and its first tag; "" when it has none or no tag ends it. */
function episodeTitleIn(p: ParsedRelease): string {
  const rest = p.series?.releaseTokens?.replace(/^[._\- ]+|[._\- ]+$/g, "");
  if (!rest) return "";
  const tokens = rest.split(/[._\s]+/);
  const words: string[] = [];
  for (const [i, t] of tokens.entries()) {
    if (!t) continue;
    const h26x =
      /^[hx]$/i.test(t) && i + 1 < tokens.length && tag.test(t + tokens[i + 1]);
    if (tag.test(t.replaceAll("-", "")) || h26x) return words.join(" ");
    words.push(t);
  }
  return "";
}

/** Compares a single-episode Release's episode title with the Series'; `unknown` for anything uncertain. */
function episodeTitle(
  orig: ParsedRelease,
  p: ParsedRelease,
  subject: Subject,
): "unknown" | "matched" | "differs" {
  if (isDaily(orig)) return "unknown";
  const named = namedEpisodes(p);
  if (!named || named.numbers.length !== 1 || named.season === 0)
    return "unknown";
  const got = episodeTitleIn(p);
  const episode = subject.episodes.find(
    (e) => e.season === named.season && e.number === named.numbers[0],
  );
  const names = [episode?.name, episode?.primaryName].filter(
    (n): n is string => !!n && !!compact(n),
  );
  if (!got || !names.length) return "unknown";
  return names.some((name) => similar(got, name)) ? "matched" : "differs";
}

/** The titles a parsed name carries. */
export const titlesOf = (p: ParsedRelease): string[] => [
  ...p.titles,
  ...(p.series?.allTitles ?? []),
  ...(p.series?.titleWithoutYear ? [p.series.titleWithoutYear] : []),
];

const words = (name: string) => normalize(name).split(" ");

/**
 * Whether a name is another one altogether: it shares no word of four letters or more with the Series' own names, and neither
 * holds the other. Never so for a Series with an original title outside the Latin script, whose releases are named by a
 * romanisation that only the aliases have.
 */
function unrelated(name: string, subject: Subject): boolean {
  if (/(?!\p{Script=Latin})\p{L}/u.test(subject.title.original_title))
    return false;
  const long = new Set(words(name).filter((w) => w.length > 3));
  return ![...subject.ownNames].some(
    (own) => similar(name, own) || words(own).some((w) => long.has(w)),
  );
}

/**
 * Why a Release found for the Series is probably another show. `orig` is the name as parsed and `p` the same with a daily
 * episode resolved. A text hit is judged on its year, episode title and alias. A hit by ID is trusted for who it is,
 * unless its name has nothing in common with the Series': indexers match names to IDs themselves, and get it wrong.
 */
export function wrongShow(
  subject: Subject,
  byId: boolean,
  orig: ParsedRelease,
  p: ParsedRelease,
  now: number,
): Rejection[] {
  const { title, episodes } = subject;
  const years = episodes
    .filter((e) => e.season !== 0 && e.airDate && Date.parse(e.airDate) <= now)
    .map((e) => Number(e.airDate!.slice(0, 4)));
  const first = Math.min(
    ...[title.year, ...years].filter((y): y is number => !!y),
  );
  const last = Math.max(0, ...years);
  const from = Number.isFinite(first) ? first - 1 : 0;
  const ended = title.tvdb_status?.toLowerCase() === "ended";
  const to =
    ended && last
      ? last + 1
      : from
        ? Math.max(new Date(now).getUTCFullYear(), last + 1)
        : 0;
  const yearNamed = !!orig.year && !!(from || to);
  const inRun =
    yearNamed && (!from || orig.year! >= from) && (!to || orig.year! <= to);

  const out: Rejection[] = [];
  if (yearNamed && !inRun) out.push("year_outside_run");
  const heard = episodeTitle(orig, p, subject);
  if (!byId && heard === "differs") out.push("episode_title_mismatch");
  const known = (names: Set<string>) =>
    titlesOf(orig).filter((t) => names.has(normalize(t)));
  const aliases = known(subject.names);
  if (!known(subject.ownNames).length && aliases.length) {
    // A name with nothing in common needs the year its show began, which tells two shows of one name apart.
    const vouched = aliases.every((a) => unrelated(a, subject))
      ? !!orig.year && !!title.year && Math.abs(orig.year - title.year) <= 1
      : byId || inRun;
    if (!vouched && heard !== "matched") out.push("alias_only");
  }
  return out;
}
