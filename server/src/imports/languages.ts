// The languages Kestrel probes, by ISO 639-2/T code, with the English names used in file names.
import {
  languageByIso,
  languageByName,
  isoOf,
  UNKNOWN,
} from "../release/index.ts";
import type { Language } from "../release/types.ts";

const names: Record<string, string> = Object.fromEntries(
  (
    "eng=English,fra=French,spa=Spanish,deu=German,ita=Italian,dan=Danish,nld=Dutch,jpn=Japanese,isl=Icelandic,zho=Chinese,rus=Russian," +
    "pol=Polish,vie=Vietnamese,swe=Swedish,nor=Norwegian,fin=Finnish,tur=Turkish,por=Portuguese,ell=Greek,kor=Korean,hun=Hungarian," +
    "heb=Hebrew,lit=Lithuanian,ces=Czech,hin=Hindi,ron=Romanian,tha=Thai,bul=Bulgarian,ara=Arabic,ukr=Ukrainian,fas=Persian," +
    "ben=Bengali,slk=Slovak,lav=Latvian,cat=Catalan,hrv=Croatian,srp=Serbian,bos=Bosnian,est=Estonian,tam=Tamil,ind=Indonesian," +
    "tel=Telugu,mkd=Macedonian,slv=Slovenian,mal=Malayalam,kan=Kannada,sqi=Albanian,afr=Afrikaans,mar=Marathi,tgl=Tagalog," +
    "urd=Urdu,roh=Romansh,mon=Mongolian,kat=Georgian"
  )
    .split(",")
    .map((pair) => pair.split("=") as [string, string]),
);

export const isKnown = (code: string) => Object.hasOwn(names, code);

/** The English name of a code, or the code itself. */
export const languageName = (code: string) => names[code] ?? code;

const codes = new Map(
  Object.entries(names).map(([code, name]) => [name.toLowerCase(), code]),
);

/** The canonical code of a parser language, or "" when it has none. */
export const codeOf = (language: Language) =>
  language.id === UNKNOWN.id
    ? ""
    : (codes.get(language.name.toLowerCase()) ?? "");

/** The code of a Title's original language as the providers give it (ISO 639-1). */
export const codeOfIso = (iso: string | null) =>
  codeOf(languageByIso(iso ?? ""));

export const languageOfCode = (code: string): Language =>
  languageByName(names[code] ?? "");

/** A file name token naming a language ("eng", "english", "en"), as its code. */
export function languageToken(token: string): string {
  if (isKnown(token)) return token;
  const byName = codes.get(token);
  if (byName) return byName;
  for (const [code, name] of Object.entries(names)) {
    if (isoOf(languageByName(name)) === token) return code;
  }
  return "";
}
