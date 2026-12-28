// How a file sits in its Version: the probed re-score of a file under the Version's Profile.
import type { TitleRecord } from "../library/records.ts";
import { classOf, type Info, resolveLanguages } from "../probe/probe.ts";
import { languageByIso, ORIGINAL } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import { evaluate, type Verdict } from "../scoring/evaluate.ts";
import type { Profile } from "../scoring/profile.ts";
import { within } from "../scoring/resolution.ts";
import { codeOf, codeOfIso, languageOfCode } from "./languages.ts";

export const originalCode = (title: Pick<TitleRecord, "original_language">) =>
  codeOfIso(title.original_language);

/** The canonical codes of the languages a release name says, "Original" read as the Title's. */
const parsedCodes = (parsed: ParsedRelease, original: string) =>
  parsed.languages.flatMap(
    (l) => (l.id === ORIGINAL.id ? original : codeOf(l)) || [],
  );

export const takesClass = (profile: Profile, info: Info) =>
  within(classOf(info), profile.minHeight, profile.maxHeight);

export interface Probed {
  verdict: Verdict;
  /** The canonical codes of the file's audio, and whether the probe could not tell them. */
  languages: string[];
  inconclusive: boolean;
}

export function score(
  title: Pick<TitleRecord, "title" | "year" | "original_language">,
  profile: Profile,
  parsed: ParsedRelease,
  info: Info,
  filename: string,
  episodeTitles?: string[],
): Probed {
  const { languages, inconclusive } = resolveLanguages(
    parsedCodes(parsed, originalCode(title)),
    info.audio,
  );
  const verdict = evaluate(
    // An inconclusive probe leaves the parsed languages to stand.
    {
      parsed,
      indexerLanguages: inconclusive
        ? []
        : languages.map(languageOfCode).filter((l) => l.id > 0),
      size: info.size,
      filename,
    },
    {
      name: title.title,
      year: title.year ?? 0,
      originalLanguage: languageByIso(title.original_language ?? ""),
      episodeTitles,
    },
    profile,
  );
  return { verdict, languages, inconclusive };
}

const has = (v: Verdict, rejection: Verdict["rejections"][number]) =>
  v.rejections.includes(rejection);

/**
 * A misfit fails the Profile's gates. `admitted` says the admin let the file in despite that: it came from an
 * overridden Grab, or it is an Original already, which a rescore keeps. `original` says the admitted file is one.
 */
export function fitOf(
  profile: Profile,
  info: Info,
  verdict: Verdict,
  admitted: boolean,
): { misfit: boolean; original: boolean } {
  return {
    original: admitted && has(verdict, "original_only"),
    misfit:
      !takesClass(profile, info) ||
      has(verdict, "language") ||
      (has(verdict, "original_only") && !admitted),
  };
}

/** What of a misfit the Profile does not accept, for the Log. */
export function misfitWhy(
  profile: Profile,
  info: Info,
  verdict: Verdict,
  admitted: boolean,
): string {
  if (!takesClass(profile, info))
    return `its resolution (${classOf(info).toUpperCase()}, ${info.width}x${info.height}) is outside what the Profile accepts`;
  if (has(verdict, "language"))
    return "its audio has no language the Profile accepts";
  if (has(verdict, "original_only") && !admitted)
    return "its audio is the Original Language only, which the Profile does not take unless offered";
  return "";
}

/** A held Original (an accepted Original Offer) is replaced by any file that is not one, whatever the Scores. */
export const replacesOriginal = (heldOriginal: boolean, verdict: Verdict) =>
  heldOriginal && !has(verdict, "original_only");
