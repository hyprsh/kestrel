import * as contract from "../api/contract/profiles.ts";
import type { Body, Reply } from "../api/contract/route.ts";
import { languageRegion } from "../api/contract/settings.ts";
import { invalidFields } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Kind } from "../release/types.ts";
import { changedKeys, recordChange } from "../settings/changes.ts";
import type { ConfigFile } from "../settings/config-file.ts";
import type { History } from "../history/history.ts";
import type {
  FormatSet,
  KindOverlay,
  Overlay,
  SizeLimit,
} from "../scoring/profile.ts";
import {
  familyName,
  kindsOf,
  type Profile,
  type Profiles,
  type Recipe,
} from "./service.ts";

type ApiOverlay = NonNullable<Body<typeof contract.patchProfile>["overlay"]>;

const fromOverlay = (o: ApiOverlay): Overlay => {
  const kind = (k: ApiOverlay["movies"]): KindOverlay => ({
    ...(k.qualities && { qualities: k.qualities }),
    ...(k.cutoff && { cutoff: k.cutoff }),
  });
  const size = (s: ApiOverlay["movie_size"]): SizeLimit => ({
    min: s.min ?? 0,
    max: s.max ?? 0,
  });
  return {
    ...(o.min_score !== null && { minScore: o.min_score }),
    ...(o.upgrade_until !== null && { upgradeUntil: o.upgrade_until }),
    movie: kind(o.movies),
    series: kind(o.series),
    movieSize: size(o.movie_size),
    episodeSize: size(o.episode_size),
  };
};

const toOverlay = (o: Overlay): ApiOverlay => {
  const kind = (k?: KindOverlay) => ({
    cutoff: k?.cutoff ?? null,
    qualities: k?.qualities ?? null,
  });
  const size = (s?: SizeLimit) => ({
    min: s?.min || null,
    max: s?.max || null,
  });
  return {
    min_score: o.minScore ?? null,
    upgrade_until: o.upgradeUntil ?? null,
    movies: kind(o.movie),
    series: kind(o.series),
    movie_size: size(o.movieSize),
    episode_size: size(o.episodeSize),
  };
};

export function profileHandlers(
  profiles: Profiles,
  configFile: ConfigFile,
  history: History,
  belowCutoff: () => Map<string, number>,
): Handler[] {
  const toApi = (p: Profile): Reply<typeof contract.createProfile> => ({
    key: p.key,
    name: p.name,
    release_family: p.releaseFamily,
    resolution: p.resolution,
    any: p.any,
    language_rule: p.languageRule,
    original_language: p.originalLanguage,
    enabled: p.enabled,
    custom: p.custom,
    kinds: kindsOf(p, profiles.primaryLanguage()),
  });

  function create(body: Body<typeof contract.createProfile>): Profile {
    const {
      name,
      copy_from,
      release_family,
      resolution,
      language_rule,
      any = false,
    } = body;
    const recipe =
      release_family !== undefined ||
      resolution !== undefined ||
      language_rule !== undefined;
    const refuse = (field: string, message: string) =>
      invalidFields([{ field, code: "invalid", message }]);
    if (recipe && copy_from !== undefined)
      throw refuse(
        "copy_from",
        "Send copy_from to copy a Profile, or a recipe, not both",
      );
    if (copy_from !== undefined && name !== undefined)
      return profiles.copy(name, copy_from);
    if (!release_family || !resolution || !language_rule)
      throw refuse(
        "release_family",
        "A recipe needs release_family, resolution and language_rule; a copy needs name and copy_from",
      );
    return profiles.add(
      {
        releaseFamily: release_family,
        resolution,
        any,
        languageRule: language_rule,
      },
      name,
    );
  }

  function scoring(
    set: FormatSet | undefined,
    trashLadder: FormatSet["ladder"] | undefined,
  ) {
    if (!set || !trashLadder) return null;
    return {
      qualities: set.qualities,
      ladder: set.ladder,
      trash_ladder: trashLadder,
      cutoff: set.cutoff || null,
      min_score: set.minScore,
      trash_min_score: set.trashMinScore,
      custom_formats: set.formats
        .map((f) => ({ name: f.cf.name, score: f.score }))
        .sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1)),
    };
  }

  const defaults = () => ({
    ...profiles.defaults(),
    from_config_file: configFile.declares("version_defaults"),
  });
  const region = () => ({
    ...profiles.region(),
    from_config_file: configFile.declares("language_region"),
  });
  const editable = () => configFile.refuse("profiles");

  return [
    handle(contract.listProfiles, () => ({
      items: profiles.list().map(toApi),
      from_config_file: configFile.declares("profiles"),
    })),
    handle(contract.createProfile, ({ body }) => {
      editable();
      return toApi(create(body));
    }),
    handle(contract.listProfileSuggestions, () => {
      const groups: Reply<typeof contract.listProfileSuggestions>["groups"] =
        [];
      for (const s of profiles.suggestions()) {
        let group = groups.at(-1);
        if (group?.release_family !== s.releaseFamily)
          groups.push(
            (group = {
              release_family: s.releaseFamily,
              name: familyName(s.releaseFamily),
              items: [],
            }),
          );
        const recipe: Recipe = s;
        group.items.push({
          name: s.name,
          release_family: recipe.releaseFamily,
          resolution: recipe.resolution,
          any: recipe.any,
          language_rule: recipe.languageRule,
          kinds: s.kinds,
        });
      }
      return { groups };
    }),
    handle(contract.listProfileDetails, () => {
      const titles = profiles.titleCounts();
      const below = belowCutoff();
      return {
        items: profiles.list().map((p) => {
          const resolved = profiles.resolve(p);
          const trash = profiles.resolve({ ...p, overlay: {} });
          const of = (kind: Kind) =>
            scoring(resolved?.sets[kind], trash?.sets[kind]?.ladder);
          return {
            key: p.key,
            titles: titles.get(p.key) ?? 0,
            below_cutoff: below.get(p.key) ?? 0,
            overlay: toOverlay(p.overlay),
            movies: of("movie"),
            series: of("series"),
          };
        }),
      };
    }),
    handle(contract.patchProfile, ({ params, body }) => {
      editable();
      return toApi(
        profiles.patch(params.key, {
          enabled: body.enabled,
          name: body.name,
          originalLanguage: body.original_language,
          overlay: body.overlay && fromOverlay(body.overlay),
        }),
      );
    }),
    handle(contract.deleteProfile, ({ params }) => {
      editable();
      profiles.remove(params.key);
    }),
    handle(contract.getVersionDefaults, defaults),
    handle(contract.patchVersionDefaults, ({ body }) => {
      configFile.refuse("version_defaults");
      profiles.setDefaults(body);
      return defaults();
    }),
    handle(languageRegion.get, region),
    handle(languageRegion.patch, ({ body }) => {
      configFile.refuse("language_region");
      const before = profiles.regionSaved() ? profiles.region() : {};
      recordChange(
        history,
        changedKeys("language_region", before, profiles.setRegion(body)),
      );
      return region();
    }),
  ];
}
