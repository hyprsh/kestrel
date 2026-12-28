// Reads the .NET regex syntax the ported patterns use into a tree, and writes
// that tree back as a JavaScript RegExp source.

export type Item =
  { lo: number; hi: number } | { esc: "w" | "W" | "d" | "D" | "s" | "S" };

export type Node =
  | { t: "seq"; items: Node[] }
  | { t: "alt"; opts: Node[] }
  | { t: "char"; c: number; ci: boolean }
  | { t: "class"; neg: boolean; items: Item[]; ci: boolean }
  | { t: "dot" | "start" | "end" | "wb" | "nwb" }
  | { t: "flags"; ci: boolean; body: Node }
  | { t: "cap"; name: string | null; index: number; body: Node }
  | { t: "look"; ahead: boolean; neg: boolean; body: Node }
  | { t: "atomic"; body: Node }
  | { t: "rep"; min: number; max: number; lazy: boolean; body: Node }
  | { t: "ref"; name: string };

export interface Ast {
  root: Node;
  ci: boolean;
  /** capture name (null for unnamed) by capture index */
  caps: (string | null)[];
  /** names whose captures JavaScript cannot list: defined under a repeat */
  repeated: Set<string>;
}

export function parse(src: string, ci: boolean, extended: boolean): Ast {
  let pos = 0;
  const caps: (string | null)[] = [];
  const fail = (why: string): never => {
    throw new Error(`${why} at ${pos} in ${src}`);
  };

  const skipExtended = () => {
    if (!extended) return;
    for (;;) {
      if (/\s/.test(src[pos] ?? "")) pos++;
      else if (src[pos] === "#")
        while (pos < src.length && src[pos] !== "\n") pos++;
      else return;
    }
  };

  const escape = (inClass: boolean, flag: boolean): Node | Item => {
    const c = src[pos++]!;
    if ("wWdDsS".includes(c)) return { esc: c as "w" };
    if (!inClass && c === "b") return { t: "wb" };
    if (!inClass && c === "B") return { t: "nwb" };
    if (c === "k") {
      const end = src.indexOf(">", pos);
      const name = src.slice(pos + 1, end);
      pos = end + 1;
      return { t: "ref", name };
    }
    if (!inClass && /[1-9]/.test(c)) return { t: "ref", name: c };
    let code: number;
    if (c === "u") {
      code = parseInt(src.slice(pos, pos + 4), 16);
      pos += 4;
    } else if (c === "x") {
      code = parseInt(src.slice(pos, pos + 2), 16);
      pos += 2;
    } else if (c === "n") code = 10;
    else if (c === "t") code = 9;
    else if (c === "r") code = 13;
    else if (/[a-zA-Z0-9]/.test(c)) return fail(`unsupported escape \\${c}`);
    else code = c.charCodeAt(0);
    return inClass ? { lo: code, hi: code } : { t: "char", c: code, ci: flag };
  };

  const charClass = (flag: boolean): Node => {
    const neg = src[pos] === "^";
    if (neg) pos++;
    const items: Item[] = [];
    let first = true;
    const one = (): Item => {
      if (src[pos] === "\\") {
        pos++;
        return escape(true, flag) as Item;
      }
      if (src.startsWith("[:", pos)) return fail("POSIX class");
      const code = src.charCodeAt(pos++);
      return { lo: code, hi: code };
    };
    while (first || src[pos] !== "]") {
      if (pos >= src.length) fail("unterminated class");
      first = false;
      const a = one();
      if ("lo" in a && src[pos] === "-" && src[pos + 1] !== "]") {
        pos++;
        if (src[pos] === "[") fail("class subtraction");
        const b = one();
        if (!("lo" in b)) fail("bad range");
        else items.push({ lo: a.lo, hi: b.lo });
      } else items.push(a);
    }
    pos++;
    return { t: "class", neg, items, ci: flag };
  };

  // Reads alternatives up to ")" or the end. An inline (?i) lasts to the end of
  // the enclosing group, so it wraps what follows.
  const alternation = (flag: boolean): Node => {
    const opts: Node[] = [];
    for (;;) {
      opts.push(sequence(flag));
      if (src[pos] !== "|") break;
      pos++;
    }
    return opts.length === 1 ? opts[0]! : { t: "alt", opts };
  };

  const close = <T>(v: T): T => {
    if (src[pos] !== ")") fail("expected )");
    pos++;
    return v;
  };

  const sequence = (flag: boolean): Node => {
    const items: Node[] = [];
    for (;;) {
      skipExtended();
      const c = src[pos];
      if (c === undefined || c === "|" || c === ")") return { t: "seq", items };
      const inline = /^\(\?(-?)i\)/.exec(src.slice(pos, pos + 5));
      if (inline) {
        pos += inline[0].length;
        const now = inline[1] !== "-";
        items.push({ t: "flags", ci: now, body: sequence(now) });
        return { t: "seq", items };
      }
      items.push(quantified(atom(flag)));
    }
  };

  const atom = (flag: boolean): Node => {
    const c = src[pos++]!;
    if (c === "^") return { t: "start" };
    if (c === "$") return { t: "end" };
    if (c === ".") return { t: "dot" };
    if (c === "[") return charClass(flag);
    if (c === "\\") {
      const e = escape(false, flag);
      return "t" in e ? e : { t: "class", neg: false, items: [e], ci: flag };
    }
    if ("*+?".includes(c)) return fail("nothing to repeat");
    if (c !== "(") return { t: "char", c: c.charCodeAt(0), ci: flag };
    if (src[pos] !== "?") {
      const index = caps.push(null) - 1;
      return close({ t: "cap", name: null, index, body: alternation(flag) });
    }
    pos++;
    const head = src.slice(pos, pos + 2);
    if (head[0] === ":") return (pos++, close(alternation(flag)));
    if (head[0] === ">")
      return (pos++, close({ t: "atomic", body: alternation(flag) }));
    if (head[0] === "=" || head[0] === "!") {
      pos++;
      return close({
        t: "look",
        ahead: true,
        neg: head[0] === "!",
        body: alternation(flag),
      });
    }
    if (head === "<=" || head === "<!") {
      pos += 2;
      return close({
        t: "look",
        ahead: false,
        neg: head === "<!",
        body: alternation(flag),
      });
    }
    if (head[0] === "<") {
      const end = src.indexOf(">", pos);
      const name = src.slice(pos + 1, end);
      pos = end + 1;
      const index = caps.push(name) - 1;
      return close({ t: "cap", name, index, body: alternation(flag) });
    }
    const mod = /^(-?)i:/.exec(src.slice(pos, pos + 3));
    if (mod) {
      pos += mod[0].length;
      const now = mod[1] !== "-";
      return close({ t: "flags", ci: now, body: alternation(now) });
    }
    return fail("unsupported group");
  };

  const quantified = (body: Node): Node => {
    for (;;) {
      skipExtended();
      let min: number;
      let max: number;
      const braces = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(pos, pos + 12));
      if (src[pos] === "*") [min, max] = [0, Infinity];
      else if (src[pos] === "+") [min, max] = [1, Infinity];
      else if (src[pos] === "?") [min, max] = [0, 1];
      else if (braces) {
        min = Number(braces[1]);
        max =
          braces[2] === undefined
            ? min
            : braces[3]
              ? Number(braces[3])
              : Infinity;
      } else return body;
      pos += braces ? braces[0].length : 1;
      const lazy = src[pos] === "?";
      if (lazy) pos++;
      body = { t: "rep", min, max, lazy, body };
    }
  };

  const root = alternation(ci);
  if (pos !== src.length) fail("unbalanced )");

  const repeated = new Set<string>();
  const walk = (n: Node, under: boolean) => {
    if (n.t === "cap" && n.name && under) repeated.add(n.name);
    if (n.t === "seq") for (const i of n.items) walk(i, under);
    else if (n.t === "alt") for (const i of n.opts) walk(i, under);
    else if (n.t === "rep") walk(n.body, under || n.max > 1);
    else if ("body" in n) walk(n.body, under);
  };
  walk(root, false);
  return { root, ci, caps, repeated };
}

const UNICODE_WORD = "\\p{L}\\p{Mn}\\p{Nd}\\p{Pc}";

/** the captures a backreference names; a number counts the unnamed groups */
export function refTargets(ast: Ast, ref: string): number[] {
  const unnamed = ast.caps.flatMap((name, i) => (name === null ? [i] : []));
  return /^\d+$/.test(ref)
    ? [unnamed[Number(ref) - 1]!]
    : ast.caps.flatMap((name, i) => (name === ref ? [i] : []));
}

/**
 * Writes the JavaScript source. With unicode, \w, \d and \b mean what they mean
 * in .NET (needs the v flag); without it they are ASCII, which is the same thing
 * for ASCII input and much faster.
 */
export function toJs(
  ast: Ast,
  unicode: boolean,
): { source: string; groups: string[] } {
  // groups[i] is the .NET name of capture i; JavaScript gets c<i>.
  const groups: string[] = [];
  const hex = (c: number) =>
    unicode
      ? `\\u{${c.toString(16)}}`
      : `\\u${c.toString(16).padStart(4, "0")}`;
  const lit = (c: number) =>
    /[a-zA-Z0-9 ]/.test(String.fromCharCode(c))
      ? String.fromCharCode(c)
      : hex(c);
  const set = (e: "w" | "W" | "d" | "D" | "s" | "S") => {
    if (!unicode || e === "s" || e === "S") return `\\${e}`;
    if (e === "d") return "\\p{Nd}";
    if (e === "D") return "\\P{Nd}";
    return e === "w" ? `[${UNICODE_WORD}]` : `[^${UNICODE_WORD}]`;
  };
  const w = `[${UNICODE_WORD}]`;
  const emit = (n: Node, ci: boolean): string => {
    switch (n.t) {
      case "seq":
        return n.items.map((i) => emit(i, ci)).join("");
      case "alt":
        return `(?:${n.opts.map((i) => emit(i, ci)).join("|")})`;
      case "char":
        return lit(n.c);
      case "class": {
        const only = n.items.length === 1 ? n.items[0]! : null;
        if (!n.neg && only && "esc" in only) return set(only.esc);
        const body = n.items
          .map((i) =>
            "esc" in i
              ? set(i.esc)
              : i.lo === i.hi
                ? lit(i.lo)
                : `${lit(i.lo)}-${lit(i.hi)}`,
          )
          .join("");
        return `[${n.neg ? "^" : ""}${body}]`;
      }
      case "dot":
        return "[^\\n]";
      case "start":
        return "^";
      case "end":
        return "$";
      case "wb":
        return unicode ? `(?:(?<=${w})(?!${w})|(?<!${w})(?=${w}))` : "\\b";
      case "nwb":
        return unicode ? `(?:(?<=${w})(?=${w})|(?<!${w})(?!${w}))` : "\\B";
      case "flags":
        return n.ci === ci
          ? `(?:${emit(n.body, ci)})`
          : `(?${n.ci ? "" : "-"}i:${emit(n.body, n.ci)})`;
      case "cap": {
        groups[n.index] = n.name ?? "";
        return `(?<c${n.index}>${emit(n.body, ci)})`;
      }
      case "look":
        return `(?${n.ahead ? "" : "<"}${n.neg ? "!" : "="}${emit(n.body, ci)})`;
      case "atomic": {
        // A lookahead never backtracks into itself, so capturing it and then
        // consuming the capture is an atomic group.
        const i = groups.length + 1000;
        return `(?=(?<a${i}>${emit(n.body, ci)}))\\k<a${i}>`;
      }
      case "rep": {
        let body = emit(n.body, ci);
        if (
          n.body.t === "seq" ||
          n.body.t === "rep" ||
          n.body.t === "look" ||
          n.body.t === "atomic"
        )
          body = `(?:${body})`;
        const q =
          n.max === Infinity
            ? n.min === 0
              ? "*"
              : n.min === 1
                ? "+"
                : `{${n.min},}`
            : n.min === 0 && n.max === 1
              ? "?"
              : n.min === n.max
                ? `{${n.min}}`
                : `{${n.min},${n.max}}`;
        return body + q + (n.lazy ? "?" : "");
      }
      case "ref": {
        const all = refTargets(ast, n.name);
        if (all.length !== 1)
          throw new Error(`backreference to repeated name ${n.name}`);
        return `\\k<c${all[0]}>`;
      }
    }
  };
  return { source: emit(ast.root, ast.ci), groups };
}
