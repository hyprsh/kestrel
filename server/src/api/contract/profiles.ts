import { route } from "./route.ts";
import * as s from "./schema.ts";

const releaseFamily = s.oneOf("bluray-web", "remux-web", "web", "sqp");
const resolution = s.oneOf("hd", "uhd");
const languageRule = s.oneOf("primary", "original", "en", "de", "fr");
const originalLanguage = s.oneOf("reject", "offer", "accept");
const kind = s.oneOf("movie", "series");

export const profile = s.object({
  key: s.string(),
  name: s.string(),
  release_family: releaseFamily,
  /** The Version it can be used for. */
  resolution,
  /** Takes SD too, up to 1080p. */
  any: s.boolean(),
  /** The audio it requires: the Primary Language, the Title's Original Language or one named language. */
  language_rule: languageRule,
  original_language: originalLanguage,
  enabled: s.boolean(),
  custom: s.boolean(),
  /** Empty when nothing backs it under the Primary Language. SQP and French Remux are Movies only. */
  kinds: s.array(kind),
});
export const profileList = s.object({
  items: s.array(profile),
  from_config_file: s.boolean(),
});

const size = s.object({
  min: s.nullable(s.int({ min: 0 })),
  max: s.nullable(s.int({ min: 0 })),
});
const quality = s.object({ name: s.string(), accepted: s.boolean() });
const kindOverlay = s.object({
  cutoff: s.nullable(s.string()),
  qualities: s.nullable(s.array(quality)),
});
/** What the household set on top of TRaSH. `null` leaves TRaSH's data, or no limit. Sizes are bytes. */
export const overlay = s.object({
  min_score: s.nullable(s.int()),
  upgrade_until: s.nullable(s.int()),
  movies: kindOverlay,
  series: kindOverlay,
  movie_size: size,
  episode_size: size,
});

const scoring = s.object({
  qualities: s.array(s.string()),
  ladder: s.array(quality),
  trash_ladder: s.array(quality),
  cutoff: s.nullable(s.string()),
  min_score: s.int(),
  trash_min_score: s.int(),
  custom_formats: s.array(s.object({ name: s.string(), score: s.int() })),
});
export const profileDetailList = s.object({
  items: s.array(
    s.object({
      key: s.string(),
      titles: s.int(),
      below_cutoff: s.int(),
      overlay,
      movies: s.nullable(scoring),
      series: s.nullable(scoring),
    }),
  ),
});

export const suggestionList = s.object({
  groups: s.array(
    s.object({
      release_family: releaseFamily,
      name: s.string(),
      items: s.array(
        s.object({
          name: s.string(),
          release_family: releaseFamily,
          resolution,
          any: s.boolean(),
          language_rule: languageRule,
          kinds: s.array(kind),
        }),
      ),
    }),
  ),
});

const key = s.object({ key: s.string() });

export const listProfiles = route({
  method: "GET",
  path: "/profiles",
  operationId: "listProfiles",
  summary: "The Profiles",
  response: profileList,
});
export const createProfile = route({
  method: "POST",
  path: "/profiles",
  operationId: "createProfile",
  summary:
    "Make a custom Profile: a copy of another (`name`, `copy_from`) or a suggested recipe",
  body: s.object({
    name: s.optional(s.string()),
    copy_from: s.optional(s.string()),
    release_family: s.optional(releaseFamily),
    resolution: s.optional(resolution),
    any: s.optional(s.boolean()),
    language_rule: s.optional(languageRule),
  }),
  response: profile,
  status: 201,
});
export const listProfileSuggestions = route({
  method: "GET",
  path: "/profiles/suggestions",
  operationId: "listProfileSuggestions",
  summary: "The recipes there is no Profile for yet",
  response: suggestionList,
});
export const listProfileDetails = route({
  method: "GET",
  path: "/profiles/details",
  operationId: "listProfileDetails",
  summary: "What each Profile accepts and scores",
  response: profileDetailList,
});
export const patchProfile = route({
  method: "PATCH",
  path: "/profiles/:key",
  operationId: "patchProfile",
  summary: "Change a Profile's settings",
  params: key,
  body: s.object({
    enabled: s.optional(s.boolean()),
    name: s.optional(s.string()),
    original_language: s.optional(originalLanguage),
    overlay: s.optional(overlay),
  }),
  response: profile,
});
export const deleteProfile = route({
  method: "DELETE",
  path: "/profiles/:key",
  operationId: "deleteProfile",
  summary: "Delete a custom Profile",
  params: key,
});

const perResolution = s.object({
  hd: s.nullable(s.string()),
  uhd: s.nullable(s.string()),
});
/** The Profile a new Movie or Series gets for its HD and its UHD Version; `null` is off. */
export const versionDefaults = s.object({
  movie: perResolution,
  series: perResolution,
  from_config_file: s.boolean(),
});
const perResolutionPatch = s.object({
  hd: s.optional(s.nullable(s.string())),
  uhd: s.optional(s.nullable(s.string())),
});

export const getVersionDefaults = route({
  method: "GET",
  path: "/settings/version-defaults",
  operationId: "getVersionDefaults",
  summary: "The Profiles new Titles get",
  response: versionDefaults,
});
export const patchVersionDefaults = route({
  method: "PATCH",
  path: "/settings/version-defaults",
  operationId: "patchVersionDefaults",
  summary: "Change the Profiles new Titles get",
  body: s.object({
    movie: s.optional(perResolutionPatch),
    series: s.optional(perResolutionPatch),
  }),
  response: versionDefaults,
});
