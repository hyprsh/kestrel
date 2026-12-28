// The Config File's `language_region`, `profiles` and `version_defaults`, applied in that order: each may depend on the one
// before.
import * as s from "../api/contract/schema.ts";
import { Problem } from "../api/problem.ts";
import { type ConfigSection, configSection } from "../settings/config-file.ts";
import { DECLARED, type Declared, type Profiles } from "./service.ts";

const profile = s.object({
  enabled: s.boolean(),
  original_language: s.oneOf("reject", "offer", "accept"),
  name: s.optional(s.string()),
  release_family: s.optional(s.oneOf("bluray-web", "remux-web", "web", "sqp")),
  resolution: s.optional(s.oneOf("hd", "uhd")),
  any: s.optional(s.boolean()),
  language_rule: s.optional(s.oneOf("primary", "original", "en", "de", "fr")),
});

// A map by key, which the Config File's own check of unknown names does not look into.
function declaredProfiles(
  value: Record<string, unknown>,
): Record<string, Declared> {
  return Object.fromEntries(
    Object.entries(value).map(([key, raw]) => {
      const issues: s.Issue[] = [];
      const entry = profile.check(raw, `profiles.${key}`, issues);
      if (issues.length)
        throw new Error(issues.map((issue) => issue.message).join("; "));
      const unknown = Object.keys(raw as object).find(
        (field) => !Object.hasOwn(profile.fields, field),
      );
      if (unknown) throw new Error(`unknown key profiles.${key}.${unknown}`);
      return [key, entry];
    }),
  );
}

const perResolution = s.object({
  hd: s.optional(s.nullable(s.string())),
  uhd: s.optional(s.nullable(s.string())),
});

// A refusal names its field, as the API's does.
function said<T>(section: string, run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    const errors = error.extra.errors?.map(
      (e) => `${section}.${e.field}: ${e.message}`,
    );
    throw new Error(errors?.join("; ") ?? `${section}: ${error.detail}`, {
      cause: error,
    });
  }
}

export function profileSections(profiles: Profiles): ConfigSection[] {
  return [
    configSection(
      "language_region",
      s.object({
        primary_language: s.oneOf("en", "de", "fr"),
        release_date_country: s.string(),
      }),
      (declared) => {
        said("language_region", () => profiles.declareRegion(declared));
      },
    ),
    configSection("profiles", s.record(), (declared) =>
      said("profiles", () => profiles.declare(declaredProfiles(declared))),
    ),
    configSection(
      "version_defaults",
      s.object({
        movie: s.optional(perResolution),
        series: s.optional(perResolution),
      }),
      (declared) => {
        // The file declares all four: one left out is off.
        const all = (of?: { hd?: string | null; uhd?: string | null }) => ({
          hd: of?.hd ?? null,
          uhd: of?.uhd ?? null,
        });
        said("version_defaults", () =>
          profiles.setDefaults(
            { movie: all(declared.movie), series: all(declared.series) },
            DECLARED,
          ),
        );
      },
    ),
  ];
}
