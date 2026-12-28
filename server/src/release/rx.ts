// The .NET Regex calls the ported code uses. RegExp does the matching; engine.ts
// only lists the captures of a repeated group, which RegExp forgets. A running
// RegExp cannot be interrupted, so callers cap the length of what they pass in.
import { type Ast, parse, toJs } from "./dotnet.ts";
import { compile, type Found, RegexTimeout } from "./engine.ts";

export interface Pattern {
  p: string;
  i?: boolean;
  x?: boolean;
  repl?: string;
}

/** How long engine.ts may spend on one match. A match that times out counts as no match. */
export const MATCH_TIMEOUT_MS = 100;

export interface Capture {
  value: string;
  index: number;
  length: number;
}

export interface Match {
  readonly index: number;
  readonly length: number;
  readonly value: string;
  /** the last capture of the named (or numbered) group */
  group(name: string | number): string | undefined;
  /** every capture of the group, in order */
  captures(name: string): Capture[];
}

interface Js {
  re: RegExp;
  groups: string[];
  indexed?: RegExp;
}

const NON_ASCII = /[^\x00-\x7f]/;

export class Rx {
  private ast_?: Ast;
  private ascii?: Js;
  private unicode?: Js;
  private own_?: (s: string, from: number) => Found | null;

  /** match on engine.ts, which has a deadline */
  bounded = false;

  constructor(readonly pattern: Pattern) {}

  get ast(): Ast {
    return (this.ast_ ??= parse(
      this.pattern.p,
      !!this.pattern.i,
      !!this.pattern.x,
    ));
  }

  /** builds both RegExps now, so a pattern from outside fails when it is loaded */
  compile(): void {
    this.js("");
    this.js("é");
  }

  private js(s: string): Js {
    const uni = NON_ASCII.test(s);
    const have = uni ? this.unicode : this.ascii;
    if (have) return have;
    const { source, groups } = toJs(this.ast, uni);
    const flags = "g" + (this.ast.ci ? "i" : "") + (uni ? "v" : "");
    const made = { re: new RegExp(source, flags), groups };
    if (uni) this.unicode = made;
    else this.ascii = made;
    return made;
  }

  private own(s: string, from: number): Found | null {
    this.own_ ??= compile(this.ast, MATCH_TIMEOUT_MS);
    try {
      return this.own_(s, from);
    } catch (e) {
      // a match that times out counts as no match, as in Go
      if (!(e instanceof RegexTimeout)) throw e;
      console.warn(`regex timed out, treating as no match: ${this.pattern.p}`);
      return null;
    }
  }

  private ownMatch(s: string, f: Found): Match {
    const names = this.ast.caps;
    const list = (want: string | number) => {
      const out: Capture[] = [];
      let unnamed = 0;
      names.forEach((name, i) => {
        if (name === null) unnamed++;
        if (name === want || (name === null && unnamed === want)) {
          const c = f.caps[i]!;
          for (let k = 0; k < c.length; k += 2)
            out.push({
              value: s.slice(c[k], c[k + 1]),
              index: c[k]!,
              length: c[k + 1]! - c[k]!,
            });
        }
      });
      return out.sort((a, b) => a.index + a.length - (b.index + b.length));
    };
    return {
      index: f.start,
      length: f.end - f.start,
      value: s.slice(f.start, f.end),
      group: (n) => list(n).at(-1)?.value,
      captures: list,
    };
  }

  private nativeMatch(s: string, js: Js, m: RegExpExecArray): Match {
    let indexed: RegExpExecArray | undefined;
    let full: Match | null | undefined;
    const slots = (want: string | number) => {
      if (typeof want === "number") {
        let unnamed = 0;
        return js.groups.flatMap((name, i) =>
          name === "" && ++unnamed === want ? [i] : [],
        );
      }
      return js.groups.flatMap((name, i) => (name === want ? [i] : []));
    };
    return {
      index: m.index,
      length: m[0].length,
      value: m[0],
      group: (want) => {
        let out: string | undefined;
        for (const i of slots(want)) out = m.groups![`c${i}`] ?? out;
        return out;
      },
      captures: (name) => {
        if (this.ast.repeated.has(name)) {
          if (full === undefined) {
            const f = this.own(s, m.index);
            full = f && this.ownMatch(s, f);
          }
          if (full) return full.captures(name);
        }
        if (!indexed) {
          js.indexed ??= new RegExp(
            js.re.source,
            js.re.flags.replace("g", "y") + "d",
          );
          js.indexed.lastIndex = m.index;
          indexed = js.indexed.exec(s)!;
        }
        const out: Capture[] = [];
        for (const i of slots(name)) {
          const at = indexed.indices!.groups![`c${i}`];
          if (at)
            out.push({
              value: s.slice(at[0], at[1]),
              index: at[0],
              length: at[1] - at[0],
            });
        }
        return out.sort((a, b) => a.index + a.length - (b.index + b.length));
      },
    };
  }

  private exec(s: string, from: number): Match | null {
    if (this.bounded) {
      const f = this.own(s, from);
      return f && this.ownMatch(s, f);
    }
    const js = this.js(s);
    js.re.lastIndex = from;
    const m = js.re.exec(s);
    return m && this.nativeMatch(s, js, m);
  }

  match(s: string): Match | null {
    return this.exec(s, 0);
  }

  matchAll(s: string): Match[] {
    const out: Match[] = [];
    for (let from = 0; from <= s.length;) {
      const m = this.exec(s, from);
      if (!m) break;
      out.push(m);
      from = m.index + (m.length || 1);
    }
    return out;
  }

  isMatch(s: string): boolean {
    if (this.bounded) return this.exec(s, 0) !== null;
    const { re } = this.js(s);
    re.lastIndex = 0;
    return re.test(s);
  }

  replaceFunc(s: string, f: (m: Match) => string): string {
    let out = "";
    let last = 0;
    for (const m of this.matchAll(s)) {
      out += s.slice(last, m.index) + f(m);
      last = m.index + m.length;
    }
    return out + s.slice(last);
  }

  /** .NET replacement syntax: $1 and ${name} */
  replace(s: string, repl: string): string {
    if (!repl.includes("$")) return this.replaceFunc(s, () => repl);
    return this.replaceFunc(s, (m) =>
      repl.replace(
        /\$(?:(\d+)|\{(\w+)\})/g,
        (_, n, name) => m.group(n ? Number(n) : name) ?? "",
      ),
    );
  }

  split(s: string): string[] {
    const out: string[] = [];
    let last = 0;
    for (const m of this.matchAll(s)) {
      out.push(s.slice(last, m.index));
      last = m.index + m.length;
    }
    out.push(s.slice(last));
    return out;
  }
}
