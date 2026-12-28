// What a TRaSH update changed in what backs the household's Profiles, in plain words.
import type { Kind } from "../release/types.ts";
import type { RawSpec } from "./conditions.ts";
import {
  backingName,
  formatsFor,
  type ProfileSpec,
  trashQualities,
} from "./profile.ts";
import type { Snapshot } from "./snapshot.ts";

export interface UsedProfile {
  name: string;
  spec: ProfileSpec;
}

export interface TrashChange {
  op: "added" | "removed" | "changed";
  what: "profile" | "custom_format" | "score" | "quality";
  /** "WEB Tier 01: 1700 → 1750 in HD" */
  text: string;
  /** the Custom Format or quality the change is about, by name */
  subject: string;
  /** the household's Profiles it touches */
  profiles: string[];
  /** a quality change the Profiles' own qualities override */
  no_effect?: boolean;
  /** the TRaSH commits behind it, when they are known */
  commits?: string[];
}

export interface TrashDiff {
  changes: TrashChange[];
  /** changes to TRaSH profiles that back none of the Profiles */
  unused: number;
}

const KINDS: Kind[] = ["movie", "series"];

/** "HD", "HD and 4K", "HD, Any and 4K" */
const names = (p: string[]) =>
  p.length <= 1 ? p.join("") : `${p.slice(0, -1).join(", ")} and ${p.at(-1)}`;

/** "release group FLUX added", "condition x265 (HD) now required" */
function conditionChanges(old: RawSpec[], now: RawSpec[]): string[] {
  const label = (s: RawSpec) =>
    `${s.implementation === "ReleaseGroupSpecification" ? "release group" : "condition"} ${s.name}`;
  const find = (list: RawSpec[], s: RawSpec) =>
    list.find(
      (o) => o.name === s.name && o.implementation === s.implementation,
    );
  const out: string[] = [];
  for (const n of now) {
    const o = find(old, n);
    if (!o) {
      out.push(`${label(n)} added`);
      continue;
    }
    if (!!o.required !== !!n.required)
      out.push(
        `${label(n)}${n.required ? " now required" : " no longer required"}`,
      );
    if (!!o.negate !== !!n.negate)
      out.push(
        `${label(n)}${n.negate ? " now negated" : " no longer negated"}`,
      );
    if (!Bun.deepEquals(o.fields, n.fields)) out.push(`${label(n)} changed`);
  }
  for (const o of old) if (!find(now, o)) out.push(`${label(o)} removed`);
  return out;
}

/** gathers the changes of several targets (a Profile for one kind), so a change they share is one line */
function differ(old: Snapshot, now: Snapshot) {
  const lines = new Map<string, TrashChange>();
  /** the Custom Formats both sets score, to compare their conditions once */
  const definitions = new Map<
    string,
    { kind: Kind; id: string; profiles: string[] }
  >();

  function add(
    key: string,
    op: TrashChange["op"],
    what: TrashChange["what"],
    subject: string,
    profile: string,
    noEffect = false,
    text = "",
  ): void {
    const id = `${key}|${noEffect}`;
    let line = lines.get(id);
    if (!line)
      lines.set(
        id,
        (line = {
          op,
          what,
          subject,
          profiles: [],
          text,
          ...(noEffect && { no_effect: true }),
        }),
      );
    if (!line.profiles.includes(profile)) line.profiles.push(profile);
  }

  /** `derive` turns TRaSH's qualities into the Profile's; `own` says the Profile sets its own. */
  function target(
    label: string,
    kind: Kind,
    backing: string,
    derive: (q: string[]) => string[],
    own: boolean,
  ): void {
    const ob = old.apps[kind].profiles.get(backing);
    const nb = now.apps[kind].profiles.get(backing);
    if (!ob || !nb) {
      if (ob || nb)
        add(
          `profile|${backing}`,
          nb ? "added" : "removed",
          "profile",
          backing,
          label,
        );
      return;
    }
    const oldFormats = new Map(
      formatsFor(old.apps[kind], ob).map((f) => [f.cf.id, f]),
    );
    const newFormats = new Map(
      formatsFor(now.apps[kind], nb).map((f) => [f.cf.id, f]),
    );
    for (const [id, f] of newFormats) {
      const o = oldFormats.get(id);
      if (!o) {
        add(`cf|${id}`, "added", "custom_format", f.cf.name, label);
        continue;
      }
      if (o.score !== f.score)
        add(
          `score|${id}|${o.score}|${f.score}`,
          "changed",
          "score",
          f.cf.name,
          label,
        );
      const key = `${kind}|${id}`;
      const d =
        definitions.get(key) ??
        definitions.set(key, { kind, id, profiles: [] }).get(key)!;
      if (!d.profiles.includes(label)) d.profiles.push(label);
    }
    for (const [id, f] of oldFormats)
      if (!newFormats.has(id))
        add(`cf|${id}`, "removed", "custom_format", f.cf.name, label);
    const oq = derive(ob.qualities);
    const nq = derive(nb.qualities);
    for (const q of nq)
      if (!oq.includes(q)) add(`q|${q}`, "added", "quality", q, label, own);
    for (const q of oq)
      if (!nq.includes(q)) add(`q|${q}`, "removed", "quality", q, label, own);
    if (
      oq.filter((q) => nq.includes(q)).join() !==
      nq.filter((q) => oq.includes(q)).join()
    )
      add("order", "changed", "quality", "", label, own);
  }

  function text(key: string, c: TrashChange): string {
    const where = names(c.profiles);
    let s: string;
    if (c.what === "profile") s = `TRaSH profile ${c.subject} behind ${where}`;
    else if (c.what === "custom_format")
      s = `Custom Format ${c.subject} in ${where}`;
    else if (c.what === "score") {
      const [, , from, to] = key.split("|");
      s = `${c.subject}: ${from} → ${to} in ${where}`;
    } else if (!c.subject) s = `Qualities reordered in ${where}`;
    else
      s = `${c.subject} ${c.op === "added" ? "added to" : "removed from"} the qualities of ${where}`;
    return c.no_effect
      ? `${s} (no effect: ${where} ${c.profiles.length > 1 ? "set" : "sets"} its own qualities)`
      : s;
  }

  /** the lines, added first, then removed, then changed, each in the order found */
  function changes(): TrashChange[] {
    for (const key of [...definitions.keys()].sort()) {
      const { kind, id, profiles } = definitions.get(key)!;
      const o = old.apps[kind].formats.get(id)!;
      const n = now.apps[kind].formats.get(id)!;
      const what = conditionChanges(o.raw, n.raw);
      if (what.length)
        for (const p of profiles)
          add(
            `def|${key}`,
            "changed",
            "custom_format",
            n.name,
            p,
            false,
            `${n.name} in ${names(profiles)}: ${what.join(", ")}`,
          );
    }
    return (["added", "removed", "changed"] as const).flatMap((op) =>
      [...lines]
        .filter(([, c]) => c.op === op)
        .map(([key, c]) => ({ ...c, text: c.text || text(key, c) })),
    );
  }

  return { target, changes, definitions };
}

/** What changed from `old` to `now` in what backs the used Profiles, and how many changes there are elsewhere. */
export function diffSnapshots(
  old: Snapshot,
  now: Snapshot,
  used: UsedProfile[],
): TrashDiff {
  const mine = differ(old, now);
  const inUse = new Set<string>();
  for (const u of used) {
    for (const kind of KINDS) {
      const backing = backingName(u.spec, kind);
      if (backing === undefined) continue;
      inUse.add(`${kind}|${backing}`);
      mine.target(
        u.name,
        kind,
        backing,
        (q) => trashQualities(u.spec, kind, q),
        !!u.spec.overlay?.[kind]?.qualities?.length,
      );
    }
  }
  const rest = differ(old, now);
  for (const kind of KINDS) {
    for (const name of [
      ...new Set([
        ...old.apps[kind].profiles.keys(),
        ...now.apps[kind].profiles.keys(),
      ]),
    ].sort()) {
      if (!inUse.has(`${kind}|${name}`))
        rest.target(name, kind, name, (q) => q, false);
    }
  }
  // a changed Custom Format counts once
  for (const key of mine.definitions.keys()) rest.definitions.delete(key);
  return { changes: mine.changes(), unused: rest.changes().length };
}
