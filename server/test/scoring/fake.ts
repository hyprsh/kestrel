// A small TRaSH-shaped snapshot in memory, so the engine is tested without
// depending on what TRaSH publishes today.
import { parse } from "../../src/release/index.ts";
import { lang } from "../../src/release/language.ts";
import type { Kind, ParsedRelease } from "../../src/release/types.ts";
import {
  evaluate,
  type Release,
  type Title,
} from "../../src/scoring/evaluate.ts";
import { type ProfileSpec, resolveProfile } from "../../src/scoring/profile.ts";
import { loadSnapshot, type Snapshot } from "../../src/scoring/snapshot.ts";

export const release = (name: string, kind: Kind = "movie"): ParsedRelease => {
  const parsed = parse(name, kind);
  if (!parsed) throw new Error(`cannot parse ${name}`);
  return parsed;
};

export const englishHD: ProfileSpec = { rule: "primary", primary: "English" };
export const germanHD: ProfileSpec = { rule: "primary", primary: "German" };
export const titleEN: Title = {
  name: "A Movie",
  year: 2020,
  originalLanguage: lang("English"),
};
export const unknownTitle: Title = {
  name: "A Movie",
  year: 2020,
  originalLanguage: lang("Unknown"),
};

const QUALITY_ITEMS = [
  ...["WEBDL", "WEBRip", "Bluray"].flatMap((s) =>
    [720, 1080, 2160].map((r) => ({ name: `${s}-${r}p`, allowed: true })),
  ),
  ...["Remux-1080p", "HDTV-1080p", "Unknown"].map((name) => ({
    name,
    allowed: false,
  })),
];
const BACKING = {
  radarr: [
    "hd-bluray-web",
    "uhd-bluray-web",
    "german-hd-bluray-web",
    "german-uhd-bluray-web",
    "french-multi-vf-hd-bluray-web",
    "french-multi-vf-uhd-bluray-web",
  ],
  sonarr: [
    "web-1080p",
    "web-2160p",
    "german-hd-bluray-web",
    "german-uhd-bluray-web",
    "french-multi-vf-bluray-web-1080p",
    "french-multi-vf-bluray-web-2160p",
  ],
};
type App = keyof typeof BACKING;

export const spec = (
  implementation: string,
  fields: object,
  { negate = false, required = false } = {},
) => ({ name: "s", implementation, negate, required, fields });
export const titleSpec = (
  value: string,
  flags?: { negate?: boolean; required?: boolean },
) => spec("ReleaseTitleSpecification", { value }, flags);
export const groupSpec = (
  value: string,
  flags?: { negate?: boolean; required?: boolean },
) => spec("ReleaseGroupSpecification", { value }, flags);

export class Fake {
  files: Record<string, unknown> = {};

  cf(
    app: App,
    id: string,
    name: string,
    scores: Record<string, number>,
    ...specifications: object[]
  ): this {
    this.files[`${app}/cf/${id}.json`] = {
      trash_id: id,
      name,
      trash_scores: scores,
      specifications,
    };
    return this;
  }

  profile(
    app: App,
    file: string,
    id: string,
    formatItems: Record<string, string> = {},
    { scoreSet = "", minScore = 0 } = {},
  ): this {
    this.files[`${app}/quality-profiles/${file}.json`] = {
      trash_id: id,
      name: file,
      trash_score_set: scoreSet,
      minFormatScore: minScore,
      items: QUALITY_ITEMS,
      formatItems,
    };
    return this;
  }

  group(
    app: App,
    file: string,
    isDefault: unknown,
    include: Record<string, string>,
    custom_formats: object[],
  ): this {
    this.files[`${app}/cf-groups/${file}.json`] = {
      name: file,
      default: isDefault,
      custom_formats,
      quality_profiles: { include },
    };
    return this;
  }

  /** What was added, plus empty files for everything else a snapshot needs. */
  complete(): Record<string, unknown> {
    const files = { ...this.files };
    for (const app of ["radarr", "sonarr"] as const) {
      for (const name of BACKING[app])
        files[`${app}/quality-profiles/${name}.json`] ??= {
          trash_id: `${app}-${name}`,
          items: QUALITY_ITEMS,
          formatItems: {},
        };
      if (!Object.keys(files).some((p) => p.startsWith(`${app}/cf/`)))
        files[`${app}/cf/none.json`] = {
          trash_id: "none",
          name: "None",
          specifications: [titleSpec("NEVERMATCHES")],
        };
      if (!Object.keys(files).some((p) => p.startsWith(`${app}/cf-groups/`)))
        files[`${app}/cf-groups/none.json`] = {};
    }
    return files;
  }

  load(commit = "", committedAt = ""): Snapshot {
    return loadSnapshot(this.complete(), commit, committedAt);
  }
}

export function judge(
  snap: Snapshot,
  profile: ProfileSpec,
  rel: string | Release,
  title: Title = titleEN,
) {
  const resolved = resolveProfile(snap, profile);
  if (!resolved) throw new Error("no profile");
  return evaluate(
    typeof rel === "string" ? { parsed: release(rel) } : rel,
    title,
    resolved,
  );
}
