// TRaSH's JSON as published, loaded all or nothing. It comes from
// the copy compiled into the binary or from a download, so none of it is
// trusted: an unknown condition type, a regex that does not compile, a missing
// trash_id or a reference to a Custom Format that is not there rejects the lot.
import type { Kind } from "../release/types.ts";
import {
  type ConditionGroup,
  compileCondition,
  groupConditions,
  type RawSpec,
  type RxCache,
} from "./conditions.ts";
import { trashCommit, trashCommittedAt, trashFiles } from "./trash.gen.ts";

export interface CustomFormat {
  id: string;
  name: string;
  scores: Record<string, number>;
  groups: ConditionGroup[];
  /** the conditions as TRaSH wrote them, for saying what an update changed */
  raw: RawSpec[];
}

export interface BackingProfile {
  id: string;
  scoreSet: string;
  minScore: number;
  /** the trash_ids in formatItems, sorted */
  formatItems: string[];
  /** allowed quality names, flattened */
  qualities: string[];
}

export interface FormatGroup {
  isDefault: boolean;
  /** the trash_ids of the profiles it applies to */
  include: Set<string>;
  formats: { id: string; on: boolean }[];
}

export interface AppData {
  formats: Map<string, CustomFormat>;
  /** by file name without .json */
  profiles: Map<string, BackingProfile>;
  groups: FormatGroup[];
}

export interface Snapshot {
  /** the TRaSH commit, "" if not recorded */
  commit: string;
  /** RFC 3339, "" if not recorded; "newer" means this */
  committedAt: string;
  apps: Record<Kind, AppData>;
}

const APPS: [Kind, string][] = [
  ["movie", "radarr"],
  ["series", "sonarr"],
];

type Json = Record<string, unknown>;
const object = (v: unknown): Json =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {};
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
// TRaSH writes flags as booleans in some files and as strings in others
const list = (v: unknown, what: string): unknown[] => {
  if (v !== undefined && !Array.isArray(v))
    throw new Error(`${what} is not a list`);
  return array(v);
};
const integer = (v: unknown, what: string): number => {
  if (!Number.isInteger(v))
    throw new Error(`${what} is not a whole number: ${JSON.stringify(v)}`);
  return v as number;
};
const truthy = (v: unknown) => String(v).toLowerCase() === "true";

function loadFormat(raw: Json, kind: Kind, cache: RxCache): CustomFormat {
  const id = text(raw.trash_id);
  const name = text(raw.name);
  const specs = array(raw.specifications) as RawSpec[];
  if (!id) throw new Error("custom format has no trash_id");
  if (!name) throw new Error("custom format has no name");
  if (!specs.length)
    throw new Error(`custom format "${name}" has no specifications`);
  const scores = Object.fromEntries(
    Object.entries(object(raw.trash_scores)).map(([set, score]) => [
      set,
      integer(score, `score "${set}"`),
    ]),
  );
  const conditions = specs.map((s, i) => {
    try {
      return compileCondition(s, kind, cache);
    } catch (e) {
      throw new Error(
        `custom format "${name}", specification ${i + 1}: ${(e as Error).message}`,
        { cause: e },
      );
    }
  });
  return { id, name, scores, groups: groupConditions(conditions), raw: specs };
}

function loadProfile(
  raw: Json,
  formats: Map<string, CustomFormat>,
): BackingProfile {
  const id = text(raw.trash_id);
  if (!id) throw new Error("quality profile has no trash_id");
  const formatItems = Object.entries(object(raw.formatItems)).map(
    ([name, ref]) => {
      if (!formats.has(text(ref)))
        throw new Error(
          `formatItems "${name}" refers to unknown trash_id ${text(ref)}`,
        );
      return text(ref);
    },
  );
  const qualities = list(raw.items, "items")
    .map(object)
    .filter((i) => i.allowed === true)
    .flatMap((i) =>
      array(i.items).length ? array(i.items).map(text) : [text(i.name)],
    );
  return {
    id,
    scoreSet: text(raw.trash_score_set),
    minScore: integer(raw.minFormatScore ?? 0, "minFormatScore"),
    formatItems: formatItems.sort(),
    qualities,
  };
}

function loadGroup(raw: Json, formats: Map<string, CustomFormat>): FormatGroup {
  return {
    isDefault: truthy(raw.default),
    include: new Set(
      Object.values(object(object(raw.quality_profiles).include)).map(text),
    ),
    formats: array(raw.custom_formats)
      .map(object)
      .map((c) => {
        const id = text(c.trash_id);
        if (!formats.has(id))
          throw new Error(`custom format refers to unknown trash_id "${id}"`);
        return { id, on: c.required === true || truthy(c.default) };
      }),
  };
}

/** files maps "radarr/cf/name.json" and the like to their parsed JSON */
export function loadSnapshot(
  files: Record<string, unknown>,
  commit = "",
  committedAt = "",
): Snapshot {
  const cache: RxCache = new Map();
  const load = (kind: Kind, app: string): AppData => {
    const data: AppData = {
      formats: new Map(),
      profiles: new Map(),
      groups: [],
    };
    const each = (dir: string, f: (raw: Json, name: string) => void) => {
      const prefix = `${app}/${dir}/`;
      const names = Object.keys(files)
        .filter((p) => p.startsWith(prefix) && p.endsWith(".json"))
        .sort();
      if (!names.length)
        throw new Error(`trash snapshot: ${app}/${dir} is empty`);
      for (const path of names) {
        try {
          f(object(files[path]), path.slice(prefix.length, -".json".length));
        } catch (e) {
          throw new Error(`trash snapshot: ${path}: ${(e as Error).message}`, {
            cause: e,
          });
        }
      }
    };
    each("cf", (raw) => {
      const cf = loadFormat(raw, kind, cache);
      const other = data.formats.get(cf.id);
      if (other)
        throw new Error(`trash_id ${cf.id} is also used by "${other.name}"`);
      data.formats.set(cf.id, cf);
    });
    each("quality-profiles", (raw, name) =>
      data.profiles.set(name, loadProfile(raw, data.formats)),
    );
    each("cf-groups", (raw) => data.groups.push(loadGroup(raw, data.formats)));
    return data;
  };
  const apps = Object.fromEntries(
    APPS.map(([kind, app]) => [kind, load(kind, app)]),
  ) as Record<Kind, AppData>;
  return { commit, committedAt, apps };
}

let embedded: Snapshot | undefined;
/** the snapshot compiled into the binary, loaded once */
export const embeddedSnapshot = (): Snapshot =>
  (embedded ??= loadSnapshot(trashFiles, trashCommit, trashCommittedAt));
