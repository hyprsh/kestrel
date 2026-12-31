// Reads the [TestCase] and [TestCaseSource] rows out of a Radarr or Sonarr
// checkout into test/release/testdata, for every fixture that is there already:
//
//   bun scripts/record-fixtures.ts radarr|sonarr <checkout>
//
// A row is {"method", "args", "description"?}. Strings, numbers, booleans, null
// and arrays are themselves; any other name, such as an enum member, is
// {"ident": "QualitySource.TV"}.
import { join } from "node:path";
import { $ } from "bun";
import { type App, pins, writeJson } from "./arr.ts";

interface Row {
  method: string;
  args: unknown[];
  description?: string;
}

const TOKEN =
  /\/\/.*|\/\*[^]*?\*\/|@"(?:[^"]|"")*"|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)+'|-?\d[\w.]*|[A-Za-z_][\w.]*|\S/g;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", 0: "\0" };

function unescape(text: string): string {
  return text.replace(/\\(?:u([\da-fA-F]{4})|(.))/g, (all, hex, char) => {
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (/["'\\]/.test(char)) return char;
    if (char in ESCAPES) return ESCAPES[char]!;
    throw new Error(`unknown escape ${all}`);
  });
}

/** The test rows of one C# fixture. What it cannot read it refuses, so no row is dropped or misread. */
export function readCases(source: string): Row[] {
  const tokens = (source.match(TOKEN) ?? []).filter((t) => !/^\/[/*]/.test(t));
  let at = 0;

  const fail = (wanted: string): never => {
    const near = tokens.slice(Math.max(0, at - 8), at + 3).join(" ");
    throw new Error(`expected ${wanted} at: ${near}`);
  };
  const accept = (token: string) => tokens[at] === token && !!++at;
  const expect = (token: string) => accept(token) || fail(token);

  function value(): unknown {
    const token = tokens[at++] ?? fail("a value");
    let result: unknown;
    if (token.startsWith('@"'))
      result = token.slice(2, -1).replaceAll('""', '"');
    else if (token.startsWith('"')) result = unescape(token.slice(1, -1));
    else if (token === "{") result = list("}");
    else if (/^-?\d/.test(token)) {
      result = Number(token);
      if (Number.isNaN(result)) fail("a number");
    } else if (token === "new") {
      // new[] { … }, new string[] { … } or new string[0]
      if (tokens[at] !== "[") at++;
      expect("[");
      const empty = accept("0");
      expect("]");
      if (!empty) expect("{");
      result = empty ? [] : list("}");
    } else if (token === "null") result = null;
    else if (token === "true" || token === "false") result = token === "true";
    else if (/^[A-Za-z_]/.test(token)) result = { ident: token };
    else fail("a value");
    // Left to the tests, which know what it does.
    if (accept(".")) {
      expect("AsOsAgnostic");
      expect("(");
      expect(")");
    }
    if (![",", ")", "}", ";"].includes(tokens[at]!)) fail("the value's end");
    return result;
  }

  function list(end: string): unknown[] {
    const values: unknown[] = [];
    while (!accept(end)) {
      values.push(value());
      if (tokens[at] !== end) expect(",");
    }
    return values;
  }

  /** The rows of `object[] name = { new object[] { … }, … };`. */
  function sourceRows(name: string): unknown[][] {
    const back = at;
    at = tokens.findIndex((t, i) => t === name && tokens[i + 1] === "=") + 2;
    if (at === 1) fail(`the case source ${name}`);
    const rows = value();
    if (!Array.isArray(rows) || !rows.every(Array.isArray))
      fail(`rows in ${name}`);
    at = back;
    return rows as unknown[][];
  }

  const rows: Row[] = [];
  let cases: Omit<Row, "method">[] = [];
  let sources: string[] = [];
  while (at < tokens.length) {
    const token = tokens[at++]!;
    const attribute = ["[", ",", ":"].includes(tokens[at - 2]!);
    if (attribute && token === "TestCase") {
      expect("(");
      const args: unknown[] = [];
      let description: string | undefined;
      while (!accept(")")) {
        const named = tokens[at + 1] === "=" && tokens[at];
        if (named) at += 2;
        const v = value();
        if (!named) args.push(v);
        else if (named === "Description") description = v as string;
        if (tokens[at] !== ")") expect(",");
      }
      cases.push({ args, ...(description && { description }) });
    } else if (attribute && token === "TestCaseSource") {
      expect("(");
      const nameof = accept("nameof") && expect("(");
      const name = value();
      sources.push(typeof name === "string" ? name : (name as any).ident);
      if (nameof) expect(")");
      expect(")");
    } else if (attribute && /\bTestCase/.test(token)) {
      fail("TestCase or TestCaseSource");
    } else if (token === "void" && tokens[at + 1] === "(") {
      const method = tokens[at]!;
      for (const c of cases) rows.push({ method, ...c });
      for (const name of sources)
        for (const args of sourceRows(name)) rows.push({ method, args });
      cases = [];
      sources = [];
    } else if (cases.length + sources.length && /[{;]/.test(token)) {
      fail("a void method below the rows");
    }
  }
  if (cases.length || sources.length) fail("a method for the last rows");
  return rows;
}

if (import.meta.main) {
  const [app, checkout] = Bun.argv.slice(2) as [App, string];
  if (!pins[app] || !checkout)
    throw new Error("usage: record-fixtures.ts radarr|sonarr <checkout>");
  const head = (await $`git -C ${checkout} rev-parse HEAD`.text()).trim();
  if (head !== pins[app].commit)
    throw new Error(
      `${checkout} is at ${head}, the pin is ${pins[app].commit}`,
    );
  const out = join(import.meta.dir, "../test/release/testdata", app);
  for (const file of [...new Bun.Glob("*.json").scanSync(out)].sort()) {
    const fixture = file.replace(".json", "");
    const source = Bun.file(
      join(checkout, "src/NzbDrone.Core.Test/ParserTests", `${fixture}.cs`),
    );
    const cases = readCases(await source.text());
    await writeJson(join(out, file), { fixture, cases });
    console.log(`${app} ${fixture}: ${cases.length} cases`);
  }
}
