// The household's Profiles, their Version defaults and the Primary Language they are resolved under.
// A Profile belongs to HD or UHD, and a new Title gets a default Profile per kind for each.
//
// Nothing branches on a Profile's key: behaviour comes from the fields. A change that can alter what stored files score
// is told to `changed`.
import type { FieldError } from "../api/problem.ts";
import { conflict, invalidFields, notFound } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import { changedKeys, recordChange } from "../settings/changes.ts";
import type { Kind } from "../release/types.ts";
import type { UsedProfile } from "../scoring/diff.ts";
import {
  type AudioLanguage,
  backingName,
  FAMILIES,
  type KindOverlay,
  type OriginalChoice,
  type Overlay,
  type Profile as ResolvedProfile,
  type ProfileSpec,
  type QualityPref,
  type ReleaseFamily,
  resolveProfile,
  type SizeLimit,
} from "../scoring/profile.ts";
import type { Snapshot } from "../scoring/snapshot.ts";

export const LANGUAGES = {
  en: "English",
  de: "German",
  fr: "French",
} as const satisfies Record<string, AudioLanguage>;
export type PrimaryLanguage = keyof typeof LANGUAGES;
export type LanguageRule = "primary" | "original" | PrimaryLanguage;
export type Resolution = "hd" | "uhd";

const KINDS: Kind[] = ["movie", "series"];
const FAMILY_NAMES: Record<ReleaseFamily, string> = {
  "bluray-web": "Bluray + WEB",
  "remux-web": "Remux + WEB",
  web: "WEB",
  sqp: "SQP",
};
export const familyName = (family: ReleaseFamily) => FAMILY_NAMES[family];
const MAX_NAME = 40;
const REGION = "language_region";
export const DECLARED = "declared in the Config File";
const COUNTRIES: Record<PrimaryLanguage, string> = {
  en: "US",
  de: "DE",
  fr: "FR",
};

export interface Region {
  primary_language: PrimaryLanguage;
  /** ISO 3166-1 alpha-2: "released" is read for it. */
  release_date_country: string;
}

/** What a Profile is made of. */
export interface Recipe {
  releaseFamily: ReleaseFamily;
  resolution: Resolution;
  /** takes SD too, up to 1080p */
  any: boolean;
  languageRule: LanguageRule;
}

export interface Profile extends Recipe {
  key: string;
  name: string;
  custom: boolean;
  enabled: boolean;
  originalLanguage: OriginalChoice;
  overlay: Overlay;
}

export interface ProfilePatch {
  enabled?: boolean;
  originalLanguage?: OriginalChoice;
  name?: string;
  /** replaces everything set on top of TRaSH */
  overlay?: Overlay;
}

/** One Profile as the Config File declares it. A builtin one keeps its name and recipe; any other gives them. */
export interface Declared {
  enabled: boolean;
  original_language: OriginalChoice;
  name?: string;
  release_family?: ReleaseFamily;
  resolution?: Resolution;
  any?: boolean;
  language_rule?: LanguageRule;
}

export type VersionDefaults = Record<Kind, Record<Resolution, string | null>>;

interface Row {
  key: string;
  name: string;
  resolution: Resolution;
  is_any: number;
  custom: number;
  enabled: number;
  release_family: ReleaseFamily;
  language_rule: LanguageRule;
  original_language: OriginalChoice;
  movie_qualities: string | null;
  series_qualities: string | null;
  movie_cutoff: string | null;
  series_cutoff: string | null;
  upgrade_until: number | null;
  min_score: number | null;
  movie_min_size: number | null;
  movie_max_size: number | null;
  episode_min_size: number | null;
  episode_max_size: number | null;
}

const kindOverlay = (
  qualities: string | null,
  cutoff: string | null,
): KindOverlay => ({
  ...(qualities && { qualities: JSON.parse(qualities) as QualityPref[] }),
  ...(cutoff && { cutoff }),
});

function fromRow(r: Row): Profile {
  return {
    key: r.key,
    name: r.name,
    resolution: r.resolution,
    any: r.is_any === 1,
    releaseFamily: r.release_family,
    languageRule: r.language_rule,
    custom: r.custom === 1,
    enabled: r.enabled === 1,
    originalLanguage: r.original_language,
    overlay: {
      ...(r.min_score !== null && { minScore: r.min_score }),
      ...(r.upgrade_until !== null && { upgradeUntil: r.upgrade_until }),
      movie: kindOverlay(r.movie_qualities, r.movie_cutoff),
      series: kindOverlay(r.series_qualities, r.series_cutoff),
      movieSize: { min: r.movie_min_size ?? 0, max: r.movie_max_size ?? 0 },
      episodeSize: {
        min: r.episode_min_size ?? 0,
        max: r.episode_max_size ?? 0,
      },
    },
  };
}

/** The Profile as scoring takes it under a Primary Language. */
export function specOf(
  p: Recipe & { originalLanguage?: OriginalChoice; overlay?: Overlay },
  primary: PrimaryLanguage,
): ProfileSpec {
  const named =
    p.languageRule !== "primary" && p.languageRule !== "original"
      ? LANGUAGES[p.languageRule]
      : undefined;
  return {
    uhd: p.resolution === "uhd",
    any: p.any,
    family: p.releaseFamily,
    rule: named ? "named" : (p.languageRule as "primary" | "original"),
    ...(named && { language: named }),
    primary: LANGUAGES[primary],
    originalChoice: p.originalLanguage,
    overlay: p.overlay,
  };
}

/** The kinds a recipe has a TRaSH profile for under a Primary Language: SQP and French Remux are Movies only. */
export const kindsOf = (p: Recipe, primary: PrimaryLanguage): Kind[] =>
  KINDS.filter((kind) => backingName(specOf(p, primary), kind) !== undefined);

// A named language that is the Primary Language is what the Primary-Language rule does.
const recipeId = (r: Recipe, primary: PrimaryLanguage) =>
  `${r.releaseFamily} ${r.resolution} ${r.any} ${r.languageRule === primary ? "primary" : r.languageRule}`;

/** "4K Remux", "HD Original", "HD French", "WEB 1080p", "SQP 2160p". */
export function recipeName({
  releaseFamily,
  resolution,
  any,
  languageRule,
}: Recipe): string {
  const res = any ? "Any" : resolution === "uhd" ? "4K" : "HD";
  const px = resolution === "uhd" ? "2160p" : "1080p";
  const parts = {
    "bluray-web": [res],
    "remux-web": [res, "Remux"],
    web: ["WEB", px],
    sqp: ["SQP", px],
  }[releaseFamily];
  if (languageRule === "original") parts.push("Original");
  else if (languageRule !== "primary") parts.push(LANGUAGES[languageRule]);
  return parts.join(" ");
}

// The Profiles a fresh install has. What new Titles get is the household's to choose, in setup.
const BUILTINS: [
  key: string,
  name: string,
  resolution: Resolution,
  any: boolean,
  rule: LanguageRule,
][] = [
  ["hd-primary", "HD", "hd", false, "primary"],
  ["hd-original", "HD Original", "hd", false, "original"],
  ["any-primary", "Any", "hd", true, "primary"],
  ["any-original", "Any Original", "hd", true, "original"],
  ["4k-primary", "4K", "uhd", false, "primary"],
  ["4k-original", "4K Original", "uhd", false, "original"],
];

const invalid = (field: string, message: string) =>
  invalidFields([{ field, code: "invalid", message }]);
const newOriginalChoice = (rule: LanguageRule): OriginalChoice =>
  rule === "original" ? "reject" : "offer";

export interface ProfilesDeps {
  store: Store;
  history: History;
  /** Told after a change that can alter what stored files score: a Profile's under its key, or all of them. */
  changed?: (why: string, key?: string) => void;
  /** The active TRaSH snapshot. */
  snapshot: () => Snapshot;
}

export function createProfiles({
  store: { db },
  history,
  snapshot,
  changed,
}: ProfilesDeps) {
  if (!db.query("SELECT 1 FROM profiles LIMIT 1").get()) {
    db.transaction(() => {
      const add = db.query(
        "INSERT INTO profiles (key, name, resolution, position, is_any, language_rule, original_language) VALUES (?, ?, ?, ?, ?, ?, ?)",
      );
      for (const [
        position,
        [key, name, resolution, any, rule],
      ] of BUILTINS.entries())
        add.run(
          key,
          name,
          resolution,
          position,
          any,
          rule,
          newOriginalChoice(rule),
        );
    })();
  }

  const savedRegion = () =>
    db
      .query<{ value: string }, [string]>(
        "SELECT value FROM settings WHERE key = ?",
      )
      .get(REGION)?.value;
  /** English with the US until saved. */
  const region = (): Region => ({
    primary_language: "en",
    release_date_country: "US",
    ...(JSON.parse(savedRegion() ?? "{}") as Partial<Region>),
  });
  const primaryLanguage = () => region().primary_language;

  const list = (): Profile[] =>
    db
      .query<Row, []>("SELECT * FROM profiles ORDER BY position")
      .all()
      .map(fromRow);

  function get(key: string): Profile {
    const row = db
      .query<Row, [string]>("SELECT * FROM profiles WHERE key = ?")
      .get(key);
    if (!row) throw notFound("no such Profile");
    return fromRow(row);
  }

  /** The Profiles a new Title defaults to or a Version is under, each with the kinds it is that for. */
  function usedKinds(): Map<string, Set<Kind>> {
    const out = new Map<string, Set<Kind>>();
    const rows = db
      .query<{ profile_key: string; kind: Kind }, []>(
        "SELECT profile_key, kind FROM version_defaults UNION SELECT v.profile_key, t.kind FROM versions v JOIN titles t ON t.id = v.title_id",
      )
      .all();
    for (const { profile_key, kind } of rows)
      (
        out.get(profile_key) ??
        out.set(profile_key, new Set()).get(profile_key)!
      ).add(kind);
    return out;
  }

  const isDefault = (key: string) =>
    !!db.query("SELECT 1 FROM version_defaults WHERE profile_key = ?").get(key);

  function checkName(name: string, key: string): void {
    if (!name) throw invalid("name", "Give the Profile a name");
    if ([...name].length > MAX_NAME)
      throw invalid("name", `A name is at most ${MAX_NAME} characters`);
    if (
      list().some(
        (p) => p.key !== key && p.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw invalid("name", "Another Profile has that name");
  }

  /** The Profile with a TRaSH-side view under the Primary Language, or null when nothing backs it. */
  const resolve = (p: Profile): ResolvedProfile | null =>
    resolveProfile(snapshot(), specOf(p, primaryLanguage()));

  // Normalised: a quality list that is TRaSH's own is dropped, and a cutoff must be one of the accepted qualities.
  function checkOverlay(p: Profile, overlay: Overlay): Overlay {
    for (const [field, size] of [
      ["overlay.episode_size", overlay.episodeSize],
      ["overlay.movie_size", overlay.movieSize],
    ] as const) {
      if (size && (size.min < 0 || size.max < 0))
        throw invalid(field, "A size cannot be negative");
      if (size && size.min > 0 && size.max > 0 && size.min > size.max)
        throw invalid(field, "The smallest size is above the largest");
    }
    const trash = resolveProfile(
      snapshot(),
      specOf({ ...p, overlay: undefined }, primaryLanguage()),
    );
    const none = { min: 0, max: 0 };
    const out: Overlay = {
      ...overlay,
      movieSize: overlay.movieSize ?? none,
      episodeSize: overlay.episodeSize ?? none,
    };
    for (const [field, kind] of [
      ["overlay.series", "series"],
      ["overlay.movies", "movie"],
    ] as const) {
      const base = trash?.sets[kind]?.ladder ?? [];
      const fill = (prefs: QualityPref[]) => [
        ...prefs,
        ...base.filter((q) => !prefs.some((x) => x.name === q.name)),
      ];
      let { qualities = [], cutoff = "" } = overlay[kind] ?? {};
      const seen = new Set<string>();
      for (const q of qualities) {
        if (!base.some((b) => b.name === q.name))
          throw invalid(`${field}.qualities`, `Unknown quality ${q.name}`);
        if (seen.has(q.name))
          throw invalid(`${field}.qualities`, `${q.name} is listed twice`);
        seen.add(q.name);
      }
      if (qualities.length) {
        if (!qualities.some((q) => q.accepted))
          throw invalid(`${field}.qualities`, "Accept at least one quality");
        if (
          JSON.stringify(fill(qualities).map((q) => [q.name, q.accepted])) ===
          JSON.stringify(base.map((q) => [q.name, q.accepted]))
        )
          qualities = [];
      }
      if (
        cutoff &&
        !(qualities.length ? fill(qualities) : base).some(
          (q) => q.name === cutoff && q.accepted,
        )
      ) {
        throw invalid(
          `${field}.cutoff`,
          `${cutoff} is not one of the accepted qualities`,
        );
      }
      out[kind] = {
        ...(qualities.length && { qualities }),
        ...(cutoff && { cutoff }),
      };
    }
    return out;
  }

  function save(p: Profile): void {
    const o = p.overlay;
    const json = (q?: QualityPref[]) =>
      q?.length
        ? JSON.stringify(q.map(({ name, accepted }) => ({ name, accepted })))
        : null;
    const size = (s: SizeLimit | undefined, end: "min" | "max") =>
      s?.[end] || null;
    db.query(
      `UPDATE profiles SET resolution = ?, is_any = ?, release_family = ?, language_rule = ?, name = ?, enabled = ?, original_language = ?, movie_qualities = ?, series_qualities = ?, movie_cutoff = ?, series_cutoff = ?,
       upgrade_until = ?, min_score = ?, movie_min_size = ?, movie_max_size = ?, episode_min_size = ?, episode_max_size = ? WHERE key = ?`,
    ).run(
      p.resolution,
      p.any,
      p.releaseFamily,
      p.languageRule,
      p.name,
      p.enabled,
      p.originalLanguage,
      json(o.movie?.qualities),
      json(o.series?.qualities),
      o.movie?.cutoff || null,
      o.series?.cutoff || null,
      o.upgradeUntil ?? null,
      o.minScore ?? null,
      size(o.movieSize, "min"),
      size(o.movieSize, "max"),
      size(o.episodeSize, "min"),
      size(o.episodeSize, "max"),
      p.key,
    );
  }

  function insert(
    p: Omit<Profile, "key" | "custom" | "enabled">,
    key = `custom-${Buffer.from(crypto.getRandomValues(new Uint8Array(4))).toString("hex")}`,
  ): Profile {
    db.query(
      `INSERT INTO profiles (key, name, resolution, position, is_any, custom, release_family, language_rule, original_language)
       VALUES (?, ?, ?, (SELECT coalesce(max(position), 0) + 1 FROM profiles), ?, 1, ?, ?, ?)`,
    ).run(
      key,
      p.name,
      p.resolution,
      p.any,
      p.releaseFamily,
      p.languageRule,
      p.originalLanguage,
    );
    const made: Profile = { ...p, key, custom: true, enabled: true };
    save(made);
    return get(key);
  }

  function recordCreated(p: Profile, reason: string): Profile {
    history.record({
      kind: "profile_created",
      message: `Profile "${p.name}" created`,
      reason,
      data: { profile: p.key, name: p.name },
    });
    return p;
  }

  function defaults(): VersionDefaults {
    const out: VersionDefaults = {
      movie: { hd: null, uhd: null },
      series: { hd: null, uhd: null },
    };
    for (const row of db
      .query<{ kind: Kind; resolution: Resolution; profile_key: string }, []>(
        "SELECT * FROM version_defaults",
      )
      .all()) {
      out[row.kind][row.resolution] = row.profile_key;
    }
    return out;
  }

  /** The Profile with the key, if it can be used for a Version of the kind at the resolution; else what is wrong. */
  function pick(
    key: string,
    kind: Kind,
    resolution: Resolution,
    field = "profile_key",
  ): Profile {
    const p = list().find((x) => x.key === key);
    const wrong = !p
      ? "No such Profile"
      : !p.enabled
        ? "That Profile is disabled"
        : p.resolution !== resolution
          ? `That is not a ${resolution.toUpperCase()} Profile`
          : !resolve(p)?.sets[kind]
            ? `That Profile does not apply to ${kind === "movie" ? "Movies" : "Series"}`
            : undefined;
    if (wrong) throw invalid(field, wrong);
    return p!;
  }

  const inVersions = (key: string): Kind[] =>
    db
      .query<{ kind: Kind }, [string]>(
        "SELECT DISTINCT t.kind FROM versions v JOIN titles t ON t.id = v.title_id WHERE v.profile_key = ?",
      )
      .all(key)
      .map((r) => r.kind);

  // The Config File can change a Profile or the Language under a Version default. Rather than end the start on what the
  // file's own `version_defaults` may be about to replace, a default that no longer fits is turned off, and logged.
  function dropDefaults(
    unfit: (p: Profile, kind: Kind, resolution: Resolution) => boolean,
  ): void {
    const rows = db
      .query<{ kind: Kind; resolution: Resolution; profile_key: string }, []>(
        "SELECT * FROM version_defaults",
      )
      .all();
    const dropped = rows.filter((r) =>
      unfit(get(r.profile_key), r.kind, r.resolution),
    );
    for (const r of dropped)
      db.query(
        "DELETE FROM version_defaults WHERE kind = ? AND resolution = ?",
      ).run(r.kind, r.resolution);
    recordChange(
      history,
      dropped.map((r) => `version_defaults.${r.kind}.${r.resolution}`),
      DECLARED,
    );
  }
  const dropUnfitDefaults = () =>
    dropDefaults(
      (p, kind, resolution) =>
        !p.enabled || p.resolution !== resolution || !resolve(p)?.sets[kind],
    );

  function declareOne(key: string, d: Declared): void {
    const fail = (message: string) => new Error(`profiles.${key}: ${message}`);
    const found = list().find((p) => p.key === key);
    let next: Profile;
    let newRecipe = !found;
    if (found && !found.custom) {
      const given = (
        [
          "name",
          "release_family",
          "resolution",
          "any",
          "language_rule",
        ] as const
      ).find((field) => d[field] !== undefined);
      if (given) throw fail(`${given} cannot be set on a builtin Profile`);
      next = found;
    } else {
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key))
        throw fail(
          "a key is lower-case letters and digits, with single hyphens between",
        );
      const {
        release_family: releaseFamily,
        resolution,
        language_rule: languageRule,
        any = false,
      } = d;
      const name = d.name?.trim();
      if (!name || !releaseFamily || !resolution || !languageRule)
        throw fail(
          "a Profile of your own needs name, release_family, resolution and language_rule",
        );
      if ([...name].length > MAX_NAME)
        throw fail(`a name is at most ${MAX_NAME} characters`);
      if (any && (resolution !== "hd" || releaseFamily !== "bluray-web"))
        throw fail("any is only Bluray + WEB in HD");
      next = {
        ...(found ?? {
          key,
          custom: true,
          enabled: true,
          originalLanguage: "reject",
          overlay: {},
        }),
        name,
        releaseFamily,
        resolution,
        any,
        languageRule,
      };
      newRecipe ||= (
        ["releaseFamily", "resolution", "any", "languageRule"] as const
      ).some((field) => found![field] !== next[field]);
    }
    next = {
      ...next,
      enabled: d.enabled,
      originalLanguage: d.original_language,
    };
    if (next.languageRule === "original" && next.originalLanguage !== "reject")
      throw fail("an Original-Language Profile has original_language reject");
    if (found && newRecipe) {
      const versions = inVersions(key);
      if (versions.length && found.resolution !== next.resolution)
        throw fail("its resolution cannot change while a Version uses it");
      const lost = versions.find((kind) => !resolve(next)?.sets[kind]);
      if (lost)
        throw fail(
          `a ${lost === "movie" ? "Movie" : "Series"} Version uses it and the new recipe does not apply to that kind`,
        );
    }
    if (next.enabled && !resolve(next)) {
      const missing = `no TRaSH profile backs it under the Primary Language ${LANGUAGES[primaryLanguage()]}`;
      if (newRecipe) throw fail(missing);
      // Nothing in the file changed: TRaSH or the Language did, which must not keep Kestrel from starting.
      console.warn(`profiles.${key} stays disabled: ${missing}`);
      next.enabled = false;
    }
    if (found && JSON.stringify(found) === JSON.stringify(next)) return;
    // the database holds a default to its Profile's resolution
    if (found && found.resolution !== next.resolution)
      dropDefaults((p) => p.key === key);
    if (!found) insert(next, key);
    db.transaction(() => {
      save(next);
      // Enabled and name change no Score.
      if (
        found &&
        (newRecipe || found.originalLanguage !== next.originalLanguage)
      )
        changed?.(`the Profile ${next.name} was edited`, key);
    })();
    recordChange(history, [`profiles.${key}`], DECLARED);
  }

  // Frees the names the file is about to give out, so that Profiles can swap them or take one from a Profile left out.
  function freeNames(declared: Record<string, Declared>): void {
    const wanted = new Map<string, string>();
    const all = list();
    for (const [key, d] of Object.entries(declared)) {
      const name = (
        d.name?.trim() || all.find((p) => p.key === key)?.name
      )?.toLowerCase();
      if (!name) continue;
      const other = wanted.get(name);
      if (other)
        throw new Error(`profiles.${key}: profiles.${other} has that name too`);
      wanted.set(name, key);
    }
    const rename = (key: string, name: string) =>
      db.query("UPDATE profiles SET name = ? WHERE key = ?").run(name, key);
    for (const p of all) {
      const d = declared[p.key];
      if (d) {
        // for the length of the transaction only: declareOne gives it its own
        if (p.custom && d.name && d.name.trim() !== p.name)
          rename(p.key, `\n${p.key}`);
      } else if (wanted.has(p.name.toLowerCase())) {
        rename(p.key, `${p.name} (${p.key})`);
        recordChange(history, [`profiles.${p.key}`], DECLARED);
      }
    }
  }

  return {
    /** The Config File's `profiles`: every Profile the household has. One it leaves out is disabled and kept. */
    declare(declared: Record<string, Declared>): void {
      freeNames(declared);
      for (const [key, d] of Object.entries(declared)) declareOne(key, d);
      for (const p of list()) {
        if (!Object.hasOwn(declared, p.key) && p.enabled) {
          save({ ...p, enabled: false });
          recordChange(history, [`profiles.${p.key}`], DECLARED);
        }
      }
      dropUnfitDefaults();
    },
    list,
    get,
    pick,
    resolve,
    defaults,
    region,
    /** Whether the language settings were ever saved: setup asks until they were. */
    regionSaved: () => savedRegion() !== undefined,
    primaryLanguage,

    patch(key: string, patch: ProfilePatch): Profile {
      const current = get(key);
      const next: Profile = {
        ...current,
        enabled: patch.enabled ?? current.enabled,
        originalLanguage: patch.originalLanguage ?? current.originalLanguage,
      };
      if (patch.name !== undefined && patch.name.trim() !== current.name) {
        if (!current.custom)
          throw invalid("name", "Only a custom Profile can be renamed");
        next.name = patch.name.trim();
        checkName(next.name, key);
      }
      if (
        next.languageRule === "original" &&
        next.originalLanguage !== "reject"
      ) {
        throw invalid(
          "original_language",
          "An Original-Language Profile already requires the Original Language, so it has no Original-Language choice",
        );
      }
      if (current.enabled && !next.enabled && isDefault(key))
        throw conflict(
          "New Titles default to that Profile: choose another default first",
        );
      if (!current.enabled && next.enabled && !resolve(next)) {
        throw invalid(
          "enabled",
          `${next.name} has no TRaSH profile under the Primary Language ${LANGUAGES[primaryLanguage()]}`,
        );
      }
      if (patch.overlay) next.overlay = checkOverlay(next, patch.overlay);
      const fields = Object.entries({
        enabled: next.enabled !== current.enabled,
        name: next.name !== current.name,
        original_language: next.originalLanguage !== current.originalLanguage,
        overlay: !Bun.deepEquals(next.overlay, current.overlay),
      }).flatMap(([field, changed]) => (changed ? [field] : []));
      if (!fields.length) return current;
      // A re-score that fails takes the change back with it.
      db.transaction(() => {
        save(next);
        if (fields.includes("overlay") || fields.includes("original_language"))
          changed?.(`the Profile ${next.name} was edited`, key);
      })();
      history.record({
        kind: "profile_changed",
        message: `Profile "${next.name}" changed: ${fields.join(", ")}`,
        reason: "edited by hand",
        data: { profile: key, name: next.name, fields },
      });
      return get(key);
    },

    /** A custom copy of another Profile: the same recipe and the same settings on top of TRaSH. */
    copy(name: string, from: string): Profile {
      const source = get(from);
      checkName(name.trim(), "");
      if (!resolve(source))
        throw invalid(
          "copy_from",
          `${source.name} has no TRaSH profile under the Primary Language ${LANGUAGES[primaryLanguage()]}`,
        );
      return recordCreated(
        insert({ ...source, name: name.trim() }),
        `copied from Profile ${from} by hand`,
      );
    },

    /** A custom Profile of a recipe. */
    add(recipe: Recipe, name = ""): Profile {
      const primary = primaryLanguage();
      if (!resolveProfile(snapshot(), specOf(recipe, primary))) {
        throw invalid(
          "release_family",
          `${familyName(recipe.releaseFamily)} has no TRaSH profile for that recipe under the Primary Language ${LANGUAGES[primary]}`,
        );
      }
      if (
        list().some((p) => recipeId(p, primary) === recipeId(recipe, primary))
      )
        throw conflict("There is already a Profile for that recipe");
      const named = name.trim() || recipeName(recipe);
      checkName(named, "");
      return recordCreated(
        insert({
          ...recipe,
          name: named,
          originalLanguage: newOriginalChoice(recipe.languageRule),
          overlay: {},
        }),
        "added from a suggested recipe by hand",
      );
    },

    remove(key: string): void {
      const p = get(key);
      if (!p.custom)
        throw invalid("key", "A builtin Profile cannot be deleted");
      if (isDefault(key))
        throw conflict(
          "New Titles default to that Profile: choose another default first",
        );
      if (db.query("SELECT 1 FROM versions WHERE profile_key = ?").get(key))
        throw conflict(
          "A Version still uses that Profile: switch it to another first",
        );
      db.query("DELETE FROM profiles WHERE key = ?").run(key);
      history.record({
        kind: "profile_deleted",
        message: `Profile "${p.name}" deleted`,
        reason: "deleted by hand",
        data: { profile: key, name: p.name },
      });
    },

    /** Every recipe there is a TRaSH profile for and no Profile yet, by family, then resolution, then language. */
    suggestions(): (Recipe & { name: string; kinds: Kind[] })[] {
      const primary = primaryLanguage();
      const have = new Set(list().map((p) => recipeId(p, primary)));
      const out: (Recipe & { name: string; kinds: Kind[] })[] = [];
      const ranges = [
        { resolution: "hd", any: false },
        { resolution: "uhd", any: false },
        { resolution: "hd", any: true },
      ] as const;
      for (const releaseFamily of FAMILIES) {
        for (const range of ranges) {
          if (range.any && releaseFamily !== "bluray-web") continue;
          for (const languageRule of [
            "primary",
            "original",
            "en",
            "de",
            "fr",
          ] as const) {
            const recipe: Recipe = { releaseFamily, ...range, languageRule };
            if (languageRule === primary || have.has(recipeId(recipe, primary)))
              continue;
            const kinds = kindsOf(recipe, primary);
            if (kinds.length)
              out.push({ ...recipe, name: recipeName(recipe), kinds });
          }
        }
      }
      return out;
    },

    /** A missing kind or resolution stays; null turns that Version off for new Titles. */
    setDefaults(
      patch: Partial<Record<Kind, Partial<Record<Resolution, string | null>>>>,
      reason?: string,
    ): VersionDefaults {
      const changes: {
        kind: Kind;
        resolution: Resolution;
        key: string | null;
      }[] = [];
      const errors: FieldError[] = [];
      const before = defaults();
      for (const kind of KINDS) {
        for (const resolution of ["hd", "uhd"] as const) {
          const key = patch[kind]?.[resolution];
          if (key === undefined || key === before[kind][resolution]) continue;
          if (key !== null) {
            try {
              pick(key, kind, resolution, `${kind}.${resolution}`);
            } catch (error) {
              errors.push(
                ...((error as ReturnType<typeof invalidFields>).extra.errors ??
                  []),
              );
              continue;
            }
          }
          changes.push({ kind, resolution, key });
        }
      }
      if (errors.length) throw invalidFields(errors);
      if (!changes.length) return before;
      db.transaction(() => {
        for (const { kind, resolution, key } of changes) {
          db.query(
            "DELETE FROM version_defaults WHERE kind = ? AND resolution = ?",
          ).run(kind, resolution);
          if (key !== null)
            db.query(
              "INSERT INTO version_defaults (kind, resolution, profile_key) VALUES (?, ?, ?)",
            ).run(kind, resolution, key);
        }
      })();
      recordChange(
        history,
        changes.map((c) => `version_defaults.${c.kind}.${c.resolution}`),
        reason,
      );
      return defaults();
    },

    /**
     * Saves the language settings. A new Primary Language is refused while a Profile that is a default or has a Version
     * would lose its TRaSH profile for that kind; an unused one that loses every backing profile is disabled.
     */
    setRegion(patch: Partial<Region>, { keepDefaults = true } = {}): Region {
      const before = region();
      const primary = patch.primary_language ?? before.primary_language;
      const moved = primary !== before.primary_language;
      const country =
        patch.release_date_country ??
        (moved ? COUNTRIES[primary] : before.release_date_country);
      if (!/^[A-Z]{2}$/.test(country))
        throw invalid(
          "release_date_country",
          "Use a two-letter uppercase country code such as US, DE or FR",
        );
      const all = list();
      if (moved) {
        const used = keepDefaults
          ? usedKinds()
          : new Map(all.map((p) => [p.key, new Set(inVersions(p.key))]));
        for (const p of all) {
          const lost = [...(used.get(p.key) ?? [])].find(
            (kind) => !kindsOf(p, primary).includes(kind),
          );
          if (lost)
            throw invalid(
              "primary_language",
              `${p.name} has no TRaSH profile for ${lost === "movie" ? "Movies" : "Series"} in ${LANGUAGES[primary]}: stop using it first`,
            );
        }
      }
      const next: Region = {
        primary_language: primary,
        release_date_country: country,
      };
      db.transaction(() => {
        for (const p of all)
          if (moved && p.enabled && !kindsOf(p, primary).length)
            db.query("UPDATE profiles SET enabled = 0 WHERE key = ?").run(
              p.key,
            );
        db.query(
          "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
        ).run(REGION, JSON.stringify(next));
        if (moved) changed?.("the Primary Language changed");
      })();
      return next;
    },

    /** The Config File's `language_region`. */
    declareRegion(declared: Region): void {
      const before = savedRegion() === undefined ? {} : region();
      recordChange(
        history,
        changedKeys(
          "language_region",
          before,
          this.setRegion(declared, { keepDefaults: false }),
        ),
        DECLARED,
      );
      dropUnfitDefaults();
    },

    /** Titles with a Version under each Profile. */
    titleCounts(): Map<string, number> {
      const rows = db
        .query<{ profile_key: string; n: number }, []>(
          "SELECT profile_key, count(*) AS n FROM versions GROUP BY profile_key",
        )
        .all();
      return new Map(rows.map((r) => [r.profile_key, r.n]));
    },

    /** The enabled Profiles, for saying what a TRaSH update changes in them and whether it can be taken at all. */
    used(): (UsedProfile & { inUse: Kind[] })[] {
      const used = usedKinds();
      const primary = primaryLanguage();
      return list()
        .filter((p) => p.enabled || used.has(p.key))
        .map((p) => ({
          name: p.name,
          spec: specOf(p, primary),
          inUse: [...(used.get(p.key) ?? [])],
        }));
    },
  };
}

export type Profiles = ReturnType<typeof createProfiles>;
