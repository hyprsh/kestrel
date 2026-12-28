import { parseLanguagesSeries } from "./language.ts";
import {
  hasLetterOrDigit,
  isBlank,
  isInt,
  lastGroup,
  stripExtension,
  tooLong,
} from "./movie.ts";
import { re, res } from "./patterns.ts";
import {
  isSeriesExt,
  parseQuality,
  parseQualityName,
  pathExtension,
} from "./quality.ts";
import type { Match } from "./rx.ts";
import type { ParsedRelease, SeriesInfo } from "./types.ts";

/** the name is unparseable and no further pattern may be tried */
class Unparseable extends Error {}

const removeExtension = (t: string) => stripExtension(t, isSeriesExt);
const spaced = (s: string) => s.replaceAll(".", " ").replaceAll("_", " ");

function validate(title: string): boolean {
  const low = title.toLowerCase();
  if (low.includes("password") && low.includes("yenc")) return false;
  if (!hasLetterOrDigit(title)) return false;
  const bare = removeExtension(title);
  if (res.rejectHashedReleasesRegexSeries.some((r) => r.isMatch(bare)))
    return false;
  if (
    (bare.startsWith("Season") || bare === "Specials") &&
    res.seasonFolderRegexes.some((r) => r.isMatch(bare))
  )
    return false;
  return true;
}

function reverse(title: string): string {
  const bare = removeExtension(title);
  return [...bare].reverse().join("") + title.slice(bare.length);
}

function simplify(input: string): string {
  if (!validate(input)) return input;
  let title = re.reversedTitleRegexSeries.isMatch(input)
    ? reverse(input)
    : input;
  title = re.websitePrefixRegex.replace(title, "");
  title = re.websitePostfixRegex.replace(title, "");
  return re.cleanTorrentSuffixRegex.replace(title, "");
}

export function releaseGroupSeries(input: string): string {
  let title = removeExtension(input.trim());
  const pre = res.preSubstitutions.find((r) => r.isMatch(title));
  if (pre) title = pre.replace(title, pre.pattern.repl!);
  title = re.websitePrefixRegex.replace(title, "");
  title = re.cleanTorrentSuffixRegex.replace(title, "");
  const anime = re.animeReleaseGroupRegex.match(title);
  if (anime) return anime.group("subgroup") ?? "";
  title = re.cleanReleaseGroupRegexSeries.replace(title, "");
  for (const r of [
    re.exceptionReleaseGroupRegexSeries,
    re.exceptionReleaseGroupRegexExactSeries,
  ]) {
    const ms = r.matchAll(title);
    if (ms.length) return lastGroup(ms, "releasegroup");
  }
  const ms = re.releaseGroupRegexSeries.matchAll(title);
  if (!ms.length) return "";
  const g = lastGroup(ms, "releasegroup");
  return isInt(g) || re.invalidReleaseGroupRegex.isMatch(g) ? "" : g;
}

export function parseSeries(originalTitle: string): ParsedRelease | null {
  let title = originalTitle;
  if (tooLong(title) || !validate(title)) return null;
  if (re.reversedTitleRegexSeries.isMatch(title)) title = reverse(title);
  let releaseTitle = removeExtension(title)
    .replaceAll("【", "[")
    .replaceAll("】", "]");
  for (const p of res.preSubstitutions)
    releaseTitle = p.replace(releaseTitle, p.pattern.repl!);

  let simpleTitle = re.simpleTitleRegexSeries.replace(releaseTitle, "");
  simpleTitle = re.websitePrefixRegex.replace(simpleTitle, "");
  simpleTitle = re.websitePostfixRegex.replace(simpleTitle, "");
  simpleTitle = re.cleanTorrentSuffixRegex.replace(simpleTitle, "");
  simpleTitle = re.cleanQualityBracketsRegex.replaceFunc(simpleTitle, (m) =>
    parseQualityName("series", m.value).quality.name !== "Unknown"
      ? ""
      : m.value,
  );

  const six = re.sixDigitAirDateRegex.match(simpleTitle);
  if (six) {
    const [y, m, d] = [
      six.group("airyear"),
      six.group("airmonth"),
      six.group("airday"),
    ];
    if (m !== "00" || d !== "00")
      simpleTitle = simpleTitle.replaceAll(
        six.group("airdate")!,
        `20${y}.${m}.${d}`,
      );
  }

  for (const r of res.reportTitleRegexSeries) {
    const matches = r.matchAll(simpleTitle);
    if (!matches.length) continue;
    let parsed: Matched | null;
    try {
      parsed = matchCollection(matches, simpleTitle, releaseTitle);
    } catch (e) {
      if (e instanceof Unparseable) return null;
      throw e;
    }
    if (!parsed) continue;
    const { info } = parsed;
    if (
      info.fullSeason &&
      info.releaseTokens!.toLowerCase().includes("special")
    ) {
      info.fullSeason = false;
      info.special = true;
    }
    const sub = matches[0]!.group("subgroup");
    let hash =
      matches[0]!.group("hash")?.replace(/^[[\]()]+|[[\]()]+$/g, "") ?? "";
    if (hash === "1280x720") hash = "";
    return {
      kind: "series",
      titles: parsed.titles,
      year: parsed.year,
      series: info,
      languages: parseLanguagesSeries(info.releaseTokens!),
      quality: parseQuality("series", title),
      releaseGroup:
        sub !== undefined && !isBlank(sub)
          ? sub
          : releaseGroupSeries(releaseTitle),
      releaseHash: hash,
      originalTitle,
      releaseTitle,
      simpleReleaseTitle: simplify(title),
    };
  }
  return null;
}

const fail = (): never => {
  throw new Unparseable();
};

const WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
];
const numerals = (s: string) =>
  s.normalize("NFKC").replace(/\p{Nd}/gu, (d) => {
    const c = d.codePointAt(0)!;
    if (c < 128) return d;
    let start = c;
    while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
    return String((c - start) % 10);
  });

function number(value: string): number {
  const n = numerals(value);
  if (isInt(n)) return Number(n);
  const w = WORDS.indexOf(value.toLowerCase());
  return w >= 0 ? w : fail();
}
const decimal = (value: string): number => {
  const n = numerals(value).trim();
  return /^\d+(\.\d+)?$/.test(n) ? Number(n) : fail();
};
const toInt = (s: string | undefined): number =>
  s !== undefined && isInt(s) ? Number(s) : fail();
const range = (start: number, count: number) =>
  Array.from({ length: Math.max(count, 0) }, (_, i) => start + i);

interface Matched {
  info: SeriesInfo;
  titles: string[];
  year: number;
}

function matchCollection(
  matches: Match[],
  simpleTitle: string,
  releaseTitle: string,
): Matched | null {
  const first = matches[0]!;
  let name = spaced(first.group("title") ?? "");
  name = re.requestInfoRegex.replace(name, "").replace(/^ +| +$/g, "");
  const airYearText = first.group("airyear") ?? "";
  const airYear = isInt(airYearText) ? Number(airYearText) : 0;
  const end = (m: Match, group: string) => {
    const c = m.captures(group).at(-1);
    return c ? c.index + c.length : 0;
  };
  let lastIndex = end(first, "title");
  const info: SeriesInfo = { season: 0 };
  const has = (m: Match, g: string) => m.group(g) !== undefined;

  if (airYear < 1900) {
    for (const m of matches) {
      const episodes = m.captures("episode");
      const absolute = m.captures("absoluteepisode");
      if (episodes.length) {
        const a = number(episodes[0]!.value);
        const b = number(episodes.at(-1)!.value);
        if (a > b) return null;
        info.episodes = range(a, b - a + 1);
        lastIndex = Math.max(lastIndex, end(m, "episode"));
        if (has(m, "special")) info.special = true;
        if (has(m, "splitepisode")) info.splitEpisode = true;
      }
      if (absolute.length) {
        const a = decimal(absolute[0]!.value);
        const b = decimal(absolute.at(-1)!.value);
        if (a > b) return null;
        if (!Number.isInteger(a) || !Number.isInteger(b)) {
          if (absolute.length !== 1) return null;
          info.specialAbsoluteEpisodes = [a];
          info.special = true;
          lastIndex = Math.max(
            lastIndex,
            absolute[0]!.index + absolute[0]!.length,
          );
        } else {
          info.absoluteEpisodes = range(a, b - a + 1);
          if (has(m, "special")) info.special = true;
          lastIndex = Math.max(lastIndex, end(m, "absoluteepisode"));
        }
      }
      if (!episodes.length && !absolute.length) {
        if (!isBlank(first.group("extras") ?? "")) info.seasonExtra = true;
        const part = first.group("seasonpart") ?? "";
        if (!isBlank(part)) {
          info.seasonPart = toInt(part);
          info.partialSeason = true;
        } else info.fullSeason = true;
      }
      if (
        episodes.length === 2 &&
        has(first, "episodecount") &&
        episodes[1]!.value === first.group("episodecount")
      ) {
        delete info.episodes;
        info.fullSeason = true;
      }
    }
    const seasons: number[] = [];
    for (const c of first.captures("season")) {
      if (!isInt(c.value)) continue;
      seasons.push(Number(c.value));
      lastIndex = Math.max(lastIndex, c.index + c.length);
    }
    if (new Set(seasons).size > 1) info.multiSeason = true;
    if (seasons.length) info.season = seasons[0]!;
    else if (!info.absoluteEpisodes?.length && info.episodes?.length) {
      info.season = 1;
      info.miniSeries = true;
    }
  } else {
    let month: number;
    let day: number;
    if (has(first, "ambiguousairmonth") && has(first, "ambiguousairday")) {
      month = toInt(first.group("ambiguousairmonth"));
      day = toInt(first.group("ambiguousairday"));
      if (day <= 12 && month <= 12) return fail();
    } else {
      month = toInt(first.group("airmonth"));
      day = toInt(first.group("airday"));
      if (month > 12) [month, day] = [day, month];
    }
    const date = new Date(Date.UTC(airYear, month - 1, day));
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      date.getUTCDate() !== day ||
      date.getUTCMonth() + 1 !== month
    )
      return fail();
    const now = new Date();
    if (
      date.getTime() >
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    )
      return fail();
    if (date.getTime() < 0 && isBlank(first.group("titleyear") ?? ""))
      return fail();
    lastIndex = Math.max(
      lastIndex,
      end(first, "airyear"),
      end(first, "airmonth"),
      end(first, "airday"),
    );
    info.airDate = date.toISOString().slice(0, 10);
    const part = first.group("part");
    if (part !== undefined) info.dailyPart = toInt(part);
  }

  info.releaseTokens =
    lastIndex < releaseTitle.length
      ? releaseTitle.slice(lastIndex)
      : releaseTitle;

  // Parser.GetSeriesTitleInfo
  let year = 0;
  let without = name;
  const inTitle = re.yearInTitleRegex.match(name);
  if (inTitle) {
    without = inTitle.group("title") ?? "";
    const y = inTitle.group("year")!;
    year = isInt(y) ? Number(y) : 0;
  }
  let allTitles: string[] = [];
  const components = re.titleComponentsRegex.match(without);
  if (components) allTitles = components.captures("title").map((c) => c.value);
  else {
    const caps = first.captures("title");
    if (caps.length > 1) allTitles = caps.map((c) => spaced(c.value));
  }
  info.titleWithoutYear = without;
  info.allTitles = allTitles;
  return {
    info,
    year,
    titles: [name, ...allTitles.filter((t) => t !== name && !isBlank(t))],
  };
}

export function parseSeriesPath(path: string): ParsedRelease | null {
  let dir = "";
  let file = path;
  const i = path.lastIndexOf("/");
  if (i >= 0) {
    file = path.slice(i + 1);
    const d = path.slice(0, i).replace(/\/+$/, "");
    dir = d.slice(d.lastIndexOf("/") + 1);
  }
  let result = parseSeries(file);
  const m = re.simpleEpisodeNumberRegex.match(file);
  if (
    m &&
    dir !== "" &&
    (!result ||
      result.series!.miniSeries ||
      result.series!.absoluteEpisodes?.length)
  ) {
    const season = re.seasonFolderRegex.match(dir)?.group("season");
    if (season !== undefined) {
      const caps = m.captures("episode");
      try {
        const a = number(caps[0]!.value);
        const b = number(caps.at(-1)!.value);
        const pad = (n: number) => String(n).padStart(2, "0");
        let made = `S${season}E${pad(a)}` + (a !== b ? `-E${pad(b)}` : "");
        const rest = m.group("remaining");
        if (rest !== undefined) made += ` ${rest}`;
        return parseSeries(made);
      } catch (e) {
        if (e instanceof Unparseable) return null;
        throw e;
      }
    }
  }
  if (!result) {
    const bare = file.slice(0, file.length - pathExtension(file).length);
    if (isInt(bare)) {
      const n = Number(bare);
      result = parseSeries(dir);
      const found = result?.series;
      if (found?.absoluteEpisodes?.includes(n)) found.absoluteEpisodes = [n];
      else if (found?.episodes?.includes(n)) found.episodes = [n];
      else result = null;
    }
  }
  return (
    result ??
    parseSeries(`${dir} ${file}`) ??
    parseSeries(dir + pathExtension(file))
  );
}
