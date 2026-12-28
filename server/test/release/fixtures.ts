// The data the tests replay: Radarr's and Sonarr's own parser suites and what
// the two programs answered for a corpus of names. See testdata/README.md.
import { expect, test } from "bun:test";

export const testdata = `${import.meta.dir}/testdata`;

export interface Case {
  method: string;
  args: any[];
}

export const read = async (path: string) =>
  Bun.file(`${testdata}/${path}`).json();

/** what a handler found wrong with one row: [name, got, wanted] for every field that differs */
export type Check = (c: Case) => [field: string, got: unknown, want: unknown][];

/**
 * One test per upstream method of a fixture. A method with neither a handler nor
 * a reason to skip it fails, so nothing is dropped silently.
 */
export async function fixture(
  app: "radarr" | "sonarr",
  name: string,
  handlers: Record<string, Check>,
  skipped: string[] = [],
) {
  const { cases } = (await read(`${app}/${name}.json`)) as { cases: Case[] };
  for (const [method, rows] of Map.groupBy(cases, (c) => c.method)) {
    if (skipped.includes(method)) continue;
    test(`${app} ${name} ${method}`, () => {
      const check = handlers[method];
      expect(check).toBeDefined();
      const failures: unknown[] = [];
      for (const c of rows) {
        for (const [field, got, want] of check!(c)) {
          if (!Bun.deepEquals(got, want))
            failures.push({
              args: c.args.map((a) =>
                typeof a === "string" ? a.slice(0, 120) : a,
              ),
              field,
              got,
              want,
            });
        }
      }
      expect(failures).toEqual([]);
    });
  }
}

/** NzbDrone's AsOsAgnostic on Linux: C:\ becomes the root and \ becomes / */
export const osAgnostic = (path: string) =>
  path.replace(/^.:/, "").replaceAll("\\", "/");

export const has = (languages: { id: number }[], wanted: { id: number }[]) =>
  wanted.every((w) => languages.some((l) => l.id === w.id));
