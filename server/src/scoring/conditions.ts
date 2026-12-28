// One TRaSH condition compiled to a test, and the rule that says
// whether a Custom Format's conditions match.
import { ORIGINAL, UNKNOWN } from "../release/language.ts";
import { Rx } from "../release/rx.ts";
import type { Kind, Language, Modifier, Source } from "../release/types.ts";

/** everything a condition can look at, assembled once per Release */
export interface Input {
  releaseTitle: string;
  filename: string;
  group: string;
  edition: string;
  source: Source;
  resolution: number;
  modifier: Modifier;
  languages: Language[];
  originalLanguage: Language;
  flags: number;
  size: number;
  year: number;
  releaseType: number;
}

/** indexer flags; usenet only ever sets scene and nuked */
export const Flag = { freeleech: 1, internal: 2, scene: 4, nuked: 8 };

export interface RawSpec {
  name?: string;
  implementation: string;
  negate?: boolean;
  required?: boolean;
  fields?: {
    value?: unknown;
    exceptLanguage?: boolean;
    min?: number;
    max?: number;
  };
}

export interface Condition {
  impl: string;
  negate: boolean;
  required: boolean;
  test: (i: Input) => boolean;
}

const COST: Record<string, number> = {
  LanguageSpecification: 2,
  ReleaseGroupSpecification: 3,
  EditionSpecification: 4,
  ReleaseTitleSpecification: 5,
};
const MODIFIERS: Modifier[] = [
  "none",
  "regional",
  "screener",
  "rawhd",
  "brdisk",
  "remux",
];
// the codes Radarr and Sonarr write in a Source condition
const SOURCES: Record<Kind, Source[]> = {
  movie: [
    "unknown",
    "cam",
    "telesync",
    "telecine",
    "workprint",
    "dvd",
    "tv",
    "webdl",
    "webrip",
    "bluray",
  ],
  series: [
    "unknown",
    "tv",
    "tvraw",
    "webdl",
    "webrip",
    "dvd",
    "bluray",
    "blurayraw",
  ],
};
const FLAGS: Record<Kind, Record<number, number>> = {
  movie: {
    1: Flag.freeleech,
    32: Flag.internal,
    128: Flag.scene,
    2048: Flag.nuked,
  },
  series: {
    1: Flag.freeleech,
    8: Flag.internal,
    16: Flag.scene,
    128: Flag.nuked,
  },
};
const GIGABYTE = 2 ** 30;

/** one Rx per pattern, shared by every condition that uses it */
export type RxCache = Map<string, Rx>;

export function compileCondition(
  raw: RawSpec,
  kind: Kind,
  cache: RxCache,
): Condition {
  const { implementation: impl, fields = {} } = raw;
  for (const [key, type, value] of [
    ["negate", "boolean", raw.negate],
    ["required", "boolean", raw.required],
    ["min", "number", fields.min],
    ["max", "number", fields.max],
  ] as const) {
    if (value !== undefined && typeof value !== type)
      throw new Error(
        `${impl} needs a ${type} as ${key}, got ${JSON.stringify(value)}`,
      );
  }
  const unknown = () =>
    new Error(`unknown condition type "${impl}" for ${kind}`);
  const only = (k: Kind) => {
    if (kind !== k) throw unknown();
  };
  const int = (): number => {
    if (!Number.isInteger(fields.value))
      throw new Error(
        `${impl} needs an integer value, got ${JSON.stringify(fields.value)}`,
      );
    return fields.value as number;
  };
  const code = <T>(list: T[], what: string): T => {
    const v = list[int()];
    if (v === undefined)
      throw new Error(`invalid ${what} condition value ${fields.value}`);
    return v;
  };
  const regex = (): Rx => {
    const p = fields.value;
    if (typeof p !== "string")
      throw new Error(`${impl} needs a regex value, got ${JSON.stringify(p)}`);
    let rx = cache.get(p);
    if (!rx) {
      rx = new Rx({ p, i: true });
      rx.compile();
      cache.set(p, rx);
    }
    return rx;
  };
  let test: (i: Input) => boolean;
  switch (impl) {
    case "ReleaseTitleSpecification": {
      const rx = regex();
      test = (i) =>
        rx.isMatch(i.releaseTitle) ||
        (i.filename !== "" && rx.isMatch(i.filename));
      break;
    }
    case "ReleaseGroupSpecification": {
      const rx = regex();
      test = (i) => i.group !== "" && rx.isMatch(i.group);
      break;
    }
    case "EditionSpecification": {
      only("movie");
      const rx = regex();
      test = (i) => rx.isMatch(i.edition);
      break;
    }
    case "LanguageSpecification": {
      const id = int();
      const except = !!fields.exceptLanguage;
      test = (i) => {
        // the Original pseudo-language stands for the Title's own when that is known
        const want =
          id === ORIGINAL.id && i.originalLanguage.id !== UNKNOWN.id
            ? i.originalLanguage.id
            : id;
        return i.languages.some((l) =>
          except ? l.id !== want : l.id === want,
        );
      };
      break;
    }
    case "SourceSpecification": {
      const want = code(SOURCES[kind], "source");
      test = (i) => i.source === want;
      break;
    }
    case "ResolutionSpecification": {
      const want = int();
      test = (i) => i.resolution === want;
      break;
    }
    case "QualityModifierSpecification": {
      only("movie");
      const want = code(MODIFIERS, "quality modifier");
      test = (i) => i.modifier === want;
      break;
    }
    case "IndexerFlagSpecification": {
      const mask = FLAGS[kind][int()] ?? 0;
      test = (i) => mask !== 0 && (i.flags & mask) === mask;
      break;
    }
    case "SizeSpecification": {
      const { min = 0, max = 0 } = fields;
      test = (i) => i.size > min * GIGABYTE && i.size <= max * GIGABYTE;
      break;
    }
    case "YearSpecification": {
      only("movie");
      const { min = 0, max = 0 } = fields;
      test = (i) => i.year !== 0 && i.year >= min && i.year <= max;
      break;
    }
    case "ReleaseTypeSpecification": {
      only("series");
      const want = code([0, 1, 2, 3], "release type");
      test = (i) => i.releaseType === want;
      break;
    }
    default:
      throw unknown();
  }
  return { impl, negate: !!raw.negate, required: !!raw.required, test };
}

export interface ConditionGroup {
  required: Condition[];
  optional: Condition[];
}

/** conditions of one kind grouped together, cheapest group first */
export function groupConditions(conditions: Condition[]): ConditionGroup[] {
  return [...Map.groupBy(conditions, (c) => c.impl)]
    .sort(([a], [b]) => (COST[a] ?? 1) - (COST[b] ?? 1))
    .map(([, list]) => ({
      required: list.filter((c) => c.required),
      optional: list.filter((c) => !c.required),
    }));
}

/**
 * As Radarr does it: a group matches unless a required condition is false or
 * every condition is, and the Custom Format matches when every group does.
 */
export function matches(groups: ConditionGroup[], input: Input): boolean {
  const holds = (c: Condition) => c.test(input) !== c.negate;
  return groups.every((g) =>
    g.required.length ? g.required.every(holds) : g.optional.some(holds),
  );
}
