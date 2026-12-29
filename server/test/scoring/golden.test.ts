// The Custom Formats pinned Radarr and Sonarr matched, with the bundled TRaSH
// data (scripts/regen-cf-golden.sh at tag `v0.17.0`), replayed through the parser and the engine.
import { expect, test } from "bun:test";
import { parse } from "../../src/release/index.ts";
import { lang } from "../../src/release/language.ts";
import type { Kind } from "../../src/release/types.ts";
import { evaluate, matchAll, type Title } from "../../src/scoring/evaluate.ts";
import {
  type AudioLanguage,
  resolveProfile,
} from "../../src/scoring/profile.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";

const snap = embeddedSnapshot();

interface Golden {
  trashCommit: string;
  titles: {
    key: string;
    name: string;
    year: number;
    originalLanguage: { name: string };
  }[];
  cases: {
    title: string;
    name: string;
    matched: string[];
    languages: { id: number }[];
  }[];
}

async function golden(app: "radarr" | "sonarr", kind: Kind) {
  const file: Golden = await Bun.file(
    `${import.meta.dir}/testdata/golden/${app}-cf.json`,
  ).json();
  expect(file.trashCommit).toBe(snap.commit);
  expect(file.cases.length).toBeGreaterThanOrEqual(500);
  const titles = new Map<string, Title>(
    file.titles.map((t) => [
      t.key,
      {
        name: t.name,
        year: t.year,
        originalLanguage: lang(t.originalLanguage.name),
      },
    ]),
  );
  return file.cases.map((c) => ({
    ...c,
    rel: { parsed: parse(c.name, kind)! },
    about: titles.get(c.title)!,
  }));
}

test.each([
  ["radarr", "movie"],
  ["sonarr", "series"],
] as const)("the matched Custom Formats equal %s’s", async (app, kind) => {
  const german = resolveProfile(snap, { rule: "primary", primary: "German" })!;
  const failures: unknown[] = [];
  for (const c of await golden(app, kind)) {
    const got = matchAll(snap, c.rel, c.about)
      .map((f) => f.id)
      .sort();
    if (!Bun.deepEquals(got, c.matched))
      failures.push({ name: c.name, got, want: c.matched });
    // Sonarr's golden languages are what it parsed, before its own fallback rules
    if (kind === "movie") {
      const languages = evaluate(c.rel, c.about, german).languages.map(
        (l) => l.id,
      );
      if (
        !Bun.deepEquals(
          languages,
          c.languages.map((l) => l.id),
        )
      )
        failures.push({ name: c.name, languages, want: c.languages });
    }
  }
  expect(failures).toEqual([]);
});

test.each([
  ["radarr", "movie"],
  ["sonarr", "series"],
] as const)(
  "a Profile scores %s’s set narrowed to its own formats",
  async (app, kind) => {
    const cases = await golden(app, kind);
    const failures: unknown[] = [];
    for (const primary of ["English", "German", "French"] as AudioLanguage[])
      for (const rule of ["primary", "original"] as const)
        for (const uhd of [false, true]) {
          const profile = resolveProfile(snap, { rule, primary, uhd })!;
          const scores = new Map(
            profile.sets[kind]!.formats.map((f) => [f.cf.id, f.score]),
          );
          for (const c of cases) {
            const want = c.matched.filter((id) => scores.has(id));
            const v = evaluate(c.rel, c.about, profile);
            const got = v.matched.map((m) => m.id).sort();
            const score = want.reduce((n, id) => n + scores.get(id)!, 0);
            if (!Bun.deepEquals(got, want) || v.score !== score)
              failures.push({ name: c.name, primary, rule, uhd, got, want });
          }
        }
    expect(failures).toEqual([]);
  },
);
