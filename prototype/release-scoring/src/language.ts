// language.go, languageparser.go and languageparser_sonarr.go
import { re } from "./patterns";
import type { Match, Rx } from "./rx";
import type { Language } from "./types";

// in id order, so the index is the id
const NAMES = (
  "Unknown,English,French,Spanish,German,Italian,Danish,Dutch,Japanese,Icelandic,Chinese,Russian,Polish,Vietnamese," +
  "Swedish,Norwegian,Finnish,Turkish,Portuguese,Flemish,Greek,Korean,Hungarian,Hebrew,Lithuanian,Czech,Hindi,Romanian," +
  "Thai,Bulgarian,Portuguese (Brazil),Arabic,Ukrainian,Persian,Bengali,Slovak,Latvian,Spanish (Latino),Catalan," +
  "Croatian,Serbian,Bosnian,Estonian,Tamil,Indonesian,Telugu,Macedonian,Slovenian,Malayalam,Kannada,Albanian," +
  "Afrikaans,Marathi,Tagalog,Urdu,Romansh,Mongolian,Georgian"
).split(",");

export const byName = new Map<string, Language>(NAMES.map((name, id) => [name, { id, name }]));
export const lang = (name: string): Language => byName.get(name)!;
export const UNKNOWN = lang("Unknown");
export const ENGLISH = lang("English");
export const GERMAN = lang("German");
export const FRENCH = lang("French");
export const ORIGINAL: Language = { id: -2, name: "Original" };

export const distinct = (ls: Language[]) => [...new Map(ls.map((l) => [l.id, l])).values()];

type Words = [word: string[], language: Language][];
const words = (spec: string): Words =>
  spec.split(",").map((s) => {
    const [ws, name] = s.split("=") as [string, string?];
    const list = ws.split("|");
    return [list, lang(name ?? list[0]![0]!.toUpperCase() + list[0]!.slice(1))];
  });

const movieWords = words(
  "english,spanish,danish,dutch,japanese,icelandic,mandarin|cantonese|chinese=Chinese,korean,russian,romanian,hindi,arabic," +
    "thai,bulgarian,polish,vietnamese,swedish,norwegian,finnish,turkish,portuguese,brazilian=Portuguese (Brazil),hungarian," +
    "hebrew,ukrainian,persian,bengali,slovak,latvian,latino=Spanish (Latino),tamil,telugu,malayalam,kannada,albanian," +
    "afrikaans,marathi,tagalog",
);
const seriesWords = words(
  "spanish,danish,dutch,japanese,icelandic,mandarin|cantonese|chinese=Chinese,korean,russian,polish,vietnamese,swedish," +
    "norwegian,finnish,turkish,portuguese,hungarian,hebrew,arabic,hindi,malayalam,ukrainian,bulgarian,slovak," +
    "brazilian|dublado=Portuguese (Brazil),latino=Spanish (Latino),latvian",
);

const groups = (spec: string): [string, Language][] =>
  spec
    .split(",")
    .map((g) => [
      g,
      g === "brazilian"
        ? lang("Portuguese (Brazil)")
        : g === "original"
          ? ORIGINAL
          : lang(g[0]!.toUpperCase() + g.slice(1)),
    ]);

const movieCase = groups("english,lithuanian,czech,polish,bulgarian,slovak,spanish,german");
const movieGroups = groups(
  "english,italian,german,flemish,greek,french,russian,bulgarian,brazilian,dutch,hungarian,hebrew,polish,chinese,spanish," +
    "catalan,ukrainian,latvian,romanian,telugu,vietnamese,japanese,korean,urdu,romansh,mongolian,georgian,original",
);
const seriesCase = groups("lithuanian,czech,polish,bulgarian,slovak");
const seriesGroups = groups(
  "english,italian,german,flemish,greek,french,russian,dutch,hungarian,hebrew,polish,chinese,bulgarian,ukrainian,spanish," +
    "thai,romanian,catalan,latvian,turkish,original",
);

const fromWords = (title: string, list: Words) => {
  const low = title.toLowerCase();
  return list.filter(([ws]) => ws.some((w) => low.includes(w))).map(([, l]) => l);
};
const fromMatches = (ms: Match[], list: [string, Language][]) =>
  ms.flatMap((m) => list.filter(([g]) => m.group(g) !== undefined).map(([, l]) => l));
const all = (r: Rx, s: string) => r.matchAll(s);

function germanMulti(languages: Language[], title: string): Language[] {
  if (languages.length === 1 && languages[0] === GERMAN) {
    if (re.germanDualLanguageRegex.isMatch(title)) languages.push(ORIGINAL);
    else if (re.germanMultiLanguageRegex.isMatch(title)) languages.push(ORIGINAL, ENGLISH);
  }
  return distinct(languages);
}

export function parseLanguages(title: string): Language[] {
  const languages = [
    ...fromWords(title, movieWords),
    ...fromMatches(all(re.caseSensitiveLanguageRegex, title), movieCase),
    ...fromMatches(all(re.languageRegex, title), movieGroups),
  ];
  return languages.length === 0 ? [UNKNOWN] : germanMulti(languages, title);
}

export function parseLanguagesSeries(input: string): Language[] {
  const title = re.cleanSeriesTitleLangRegex.replace(input, "$1");
  const first = re.caseSensitiveLanguageRegexSeries.match(title);
  const languages = [
    ...fromWords(title, seriesWords),
    ...fromMatches(first ? [first] : [], seriesCase),
    ...fromMatches(all(re.languageRegexSeries, title), seriesGroups),
  ];
  if (title.toLowerCase().includes("english")) languages.push(ENGLISH);
  return languages.length === 0 ? [UNKNOWN] : germanMulti(languages, title);
}
