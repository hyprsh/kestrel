// A backtracking matcher with .NET's behaviour where JavaScript's RegExp has
// none: every capture of a repeated group is kept, lookbehind reads right to
// left, and a match gives up after a deadline.
import { type Ast, type Item, type Node, refTargets } from "./dotnet.ts";

export class RegexTimeout extends Error {}

export interface Found {
  start: number;
  end: number;
  /** [start, end] pairs by capture index, in the order they were captured */
  caps: number[][];
}

type Next = (i: number) => boolean;
type Matcher = (i: number, next: Next) => boolean;

const UWORD = /[\p{L}\p{Mn}\p{Nd}\p{Pc}]/u;
const UDIGIT = /\p{Nd}/u;
const isWord = (c: number) =>
  c < 128
    ? (c >= 97 && c <= 122) ||
      (c >= 65 && c <= 90) ||
      (c >= 48 && c <= 57) ||
      c === 95
    : UWORD.test(String.fromCharCode(c));
const isDigit = (c: number) =>
  c < 128 ? c >= 48 && c <= 57 : UDIGIT.test(String.fromCharCode(c));
const SPACE = /\s/;
const lower = (c: number) =>
  c < 128
    ? c >= 65 && c <= 90
      ? c + 32
      : c
    : String.fromCharCode(c).toLowerCase().charCodeAt(0);
const upper = (c: number) =>
  c < 128
    ? c >= 97 && c <= 122
      ? c - 32
      : c
    : String.fromCharCode(c).toUpperCase().charCodeAt(0);

function itemTest(items: Item[]): (c: number) => boolean {
  return (c) => {
    for (const it of items) {
      if ("lo" in it) {
        if (c >= it.lo && c <= it.hi) return true;
        continue;
      }
      const e = it.esc;
      const hit =
        e === "w" || e === "W"
          ? isWord(c)
          : e === "d" || e === "D"
            ? isDigit(c)
            : SPACE.test(String.fromCharCode(c));
      if (hit !== (e === "W" || e === "D" || e === "S")) return true;
    }
    return false;
  };
}

export function compile(
  ast: Ast,
  timeoutMs: number,
): (s: string, from: number) => Found | null {
  let s = "";
  let caps: number[][] = [];
  let steps = 0;
  let deadline = 0;
  const tick = () => {
    if ((++steps & 1023) === 0 && performance.now() > deadline)
      throw new RegexTimeout();
  };

  /** the test of a node that consumes exactly one code unit, else null */
  const single = (n: Node): ((c: number) => boolean) | null => {
    if (n.t === "char") {
      const want = lower(n.c);
      return n.ci ? (c) => lower(c) === want : (c) => c === n.c;
    }
    if (n.t === "dot") return (c) => c !== 10;
    if (n.t === "class") {
      const has = itemTest(n.items);
      const test = n.ci
        ? (c: number) => has(c) || has(lower(c)) || has(upper(c))
        : has;
      // answers for ASCII are computed once
      const table = new Uint8Array(128);
      for (let c = 0; c < 128; c++) table[c] = test(c) !== n.neg ? 1 : 0;
      return (c) => (c < 128 ? table[c] === 1 : test(c) !== n.neg);
    }
    return null;
  };

  const build = (n: Node, dir: 1 | -1): Matcher => {
    const one = single(n);
    if (one) {
      return dir === 1
        ? (i, next) => i < s.length && one(s.charCodeAt(i)) && next(i + 1)
        : (i, next) => i > 0 && one(s.charCodeAt(i - 1)) && next(i - 1);
    }
    switch (n.t) {
      case "seq": {
        const parts = n.items.map((p) => build(p, dir));
        if (dir === -1) parts.reverse();
        let all: Matcher = (i, next) => next(i);
        for (let k = parts.length - 1; k >= 0; k--) {
          const head = parts[k]!;
          const tail = all;
          all =
            k === parts.length - 1
              ? head
              : (i, next) => head(i, (j) => tail(j, next));
        }
        return all;
      }
      case "alt": {
        const opts = n.opts.map((p) => build(p, dir));
        return (i, next) => {
          tick();
          for (const o of opts) if (o(i, next)) return true;
          return false;
        };
      }
      case "flags":
        return build(n.body, dir);
      case "start":
        return (i, next) => i === 0 && next(i);
      case "end":
        return (i, next) =>
          (i === s.length || (i === s.length - 1 && s.charCodeAt(i) === 10)) &&
          next(i);
      case "wb":
      case "nwb": {
        const want = n.t === "wb";
        return (i, next) => {
          const before = i > 0 && isWord(s.charCodeAt(i - 1));
          const after = i < s.length && isWord(s.charCodeAt(i));
          return (before !== after) === want && next(i);
        };
      }
      case "cap": {
        const body = build(n.body, dir);
        const stack = n.index;
        return (i, next) =>
          body(i, (j) => {
            const c = caps[stack]!;
            if (dir === 1) c.push(i, j);
            else c.push(j, i);
            if (next(j)) return true;
            c.length -= 2;
            return false;
          });
      }
      case "ref": {
        const index = refTargets(ast, n.name)[0]!;
        return (i, next) => {
          const c = caps[index]!;
          if (c.length === 0) return false;
          const text = s.slice(c[c.length - 2], c[c.length - 1]);
          const at = dir === 1 ? i : i - text.length;
          return (
            at >= 0 &&
            s.startsWith(text, at) &&
            next(dir === 1 ? i + text.length : at)
          );
        };
      }
      case "look":
      case "atomic": {
        const body = build(n.body, n.t === "atomic" ? dir : n.ahead ? 1 : -1);
        const neg = n.t === "look" && n.neg;
        const consume = n.t === "atomic";
        return (i, next) => {
          const marks = caps.map((c) => c.length);
          const restore = () => caps.forEach((c, k) => (c.length = marks[k]!));
          let end = i;
          const ok = body(i, (j) => ((end = j), true));
          if (neg) {
            restore();
            return !ok && next(i);
          }
          if (ok && next(consume ? end : i)) return true;
          restore();
          return false;
        };
      }
      case "rep": {
        const { min, max, lazy } = n;
        const test = single(n.body);
        if (test) {
          const at =
            dir === 1
              ? (i: number) => i < s.length && test(s.charCodeAt(i))
              : (i: number) => i > 0 && test(s.charCodeAt(i - 1));
          return (i, next) => {
            let count = 0;
            let j = i;
            const want = lazy ? min : max;
            while (count < want && at(j)) {
              j += dir;
              count++;
              tick();
            }
            if (count < min) return false;
            for (;;) {
              tick();
              if (next(j)) return true;
              if (lazy) {
                if (count >= max || !at(j)) return false;
                j += dir;
                count++;
              } else {
                if (count <= min) return false;
                j -= dir;
                count--;
              }
            }
          };
        }
        const body = build(n.body, dir);
        return (i, next) => {
          const step = (count: number, at: number): boolean => {
            tick();
            // an iteration that consumed nothing ends the loop, as in .NET
            const again = () =>
              body(at, (j) =>
                j === at && count >= min ? false : step(count + 1, j),
              );
            if (count < min) return again();
            if (count >= max) return next(at);
            return lazy ? next(at) || again() : again() || next(at);
          };
          return step(0, i);
        };
      }
      default:
        throw new Error(`unhandled node ${n.t}`);
    }
  };

  const root = build(ast.root, 1);
  const first = ast.root.t === "seq" ? ast.root.items[0] : undefined;
  const anchored = first?.t === "start";

  return (input, from) => {
    s = input;
    caps = ast.caps.map(() => []);
    deadline = performance.now() + timeoutMs;
    let end = 0;
    const last = anchored ? 0 : s.length;
    for (let i = from; i <= last; i++) {
      tick();
      if (root(i, (j) => ((end = j), true))) return { start: i, end, caps };
    }
    return null;
  };
}
