// Fuzzy matching, shared by the command menu (ranked, highlighted) and the free text of the
// Library and Log filters (per word, yes or no). No dependency: folding, a few tiers of match
// and a bounded edit distance for typos are all it needs.

/**
 * Text folded for matching: lower-case letters and digits with accents and punctuation
 * dropped, `&` read as "and". `starts` lists where each word begins, and `mask` is the
 * 26-bit set of ASCII a–z letters present in `s`. `at` and `words` are computed on demand.
 */
type Folded = {
  s: string;
  starts: number[];
  mask: number;
  src: string;
  at?: number[];
  words?: string[];
  wordMasks?: number[];
};

// Lookup table for ASCII 0..127: 0 = separator, 1 = apostrophe, 2 = '&', else folded char code.
const ASCII = new Uint8Array(128);
for (let c = 48; c <= 57; c++) ASCII[c] = c;
for (let c = 65; c <= 90; c++) ASCII[c] = c + 32;
for (let c = 97; c <= 122; c++) ASCII[c] = c;
ASCII[39] = 1; // '
ASCII[96] = 1; // `
ASCII[38] = 2; // &

let atBuf = new Int32Array(256);
const asciiHave = new Uint16Array(128);
let dpBuf = new Uint16Array(1024);

function foldUnicode(text: string): Folded {
  let s = "";
  const at: number[] = [];
  const starts: number[] = [];
  let mask = 0;
  let inWord = false;
  const emit = (ch: string, i: number) => {
    if (!inWord) {
      starts.push(s.length);
      inWord = true;
    }
    s += ch;
    at.push(i);
    const cc = ch.charCodeAt(0);
    if (cc >= 97 && cc <= 122) mask |= 1 << (cc - 97);
  };
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 39 || code === 96 || code === 0x2019 || code === 0x02bc)
      continue; // "Schindler's" is one word
    if (code === 38) {
      inWord = false;
      emit("a", i);
      emit("n", i);
      emit("d", i);
      inWord = false;
      continue;
    }
    if (code < 128) {
      const m = ASCII[code];
      if (m > 2) emit(String.fromCharCode(m), i);
      else inWord = false;
      continue;
    }
    for (const ch of text[i]
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()) {
      if (/[\p{L}\p{N}]/u.test(ch)) emit(ch, i);
      else inWord = false;
    }
  }
  return { s, starts, mask, src: text, at };
}

function fold(text: string): Folded {
  const len = text.length;
  if (len === 0) return { s: "", starts: [], mask: 0, src: text };
  const lower = text.toLowerCase();
  if (lower.length !== len) return foldUnicode(text);
  const starts: number[] = [];
  let s = "";
  let mask = 0;
  let inWord = false;
  let runStart = -1;
  for (let i = 0; i < len; i++) {
    const code = lower.charCodeAt(i);
    if (code < 128) {
      const m = ASCII[code];
      if (m > 2) {
        if (!inWord) {
          starts.push(s.length);
          inWord = true;
        }
        if (runStart < 0) runStart = i;
        if (m >= 97) mask |= 1 << (m - 97);
      } else if (m === 0) {
        if (runStart >= 0) {
          s += lower.slice(runStart, i);
          runStart = -1;
        }
        inWord = false;
      } else if (m === 1) {
        if (runStart >= 0) {
          s += lower.slice(runStart, i);
          runStart = -1;
        }
      } else {
        if (runStart >= 0) {
          s += lower.slice(runStart, i);
          runStart = -1;
        }
        starts.push(s.length);
        s += "and";
        mask |= (1 << 0) | (1 << 13) | (1 << 3);
        inWord = false;
      }
    } else if (code === 0x2019 || code === 0x02bc) {
      if (runStart >= 0) {
        s += lower.slice(runStart, i);
        runStart = -1;
      }
    } else {
      return foldUnicode(text);
    }
  }
  if (runStart >= 0) s += runStart === 0 ? lower : lower.slice(runStart);
  return { s, starts, mask, src: text };
}

function wordsOf(f: Folded): { words: string[]; wordMasks: number[] } {
  if (f.words && f.wordMasks) return { words: f.words, wordMasks: f.wordMasks };
  const { s, starts } = f;
  const n = starts.length;
  const words = new Array<string>(n);
  const wordMasks = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const a = starts[i];
    const b = i + 1 < n ? starts[i + 1] : s.length;
    words[i] = s.slice(a, b);
    let wm = 0;
    for (let j = a; j < b; j++) {
      const c = s.charCodeAt(j);
      if (c >= 97 && c <= 122) wm |= 1 << (c - 97);
    }
    wordMasks[i] = wm;
  }
  f.words = words;
  f.wordMasks = wordMasks;
  return { words, wordMasks };
}

/** How well a query matches: higher is better, and `ranges` are the matched parts of the text. */
export type Match = { score: number; ranges: [number, number][] };

/** The tiers, best first; the score puts every match of a tier above the next one's. */
const EXACT = 5;
const PREFIX = 4;
const WORD_START = 3;
const SUBSEQUENCE = 2;
const TYPO = 1;

/** Fills `atBuf[0..need)` with the original indices for an ASCII-folded string. */
function fillAsciiAt(src: string, need: number): Int32Array {
  if (need > atBuf.length) {
    let cap = atBuf.length;
    while (cap < need) cap <<= 1;
    atBuf = new Int32Array(cap);
  }
  let sLen = 0;
  for (let i = 0; i < src.length && sLen < need; i++) {
    const code = src.charCodeAt(i);
    if (code < 128) {
      const m = ASCII[code];
      if (m > 2) atBuf[sLen++] = i;
      else if (m === 2) {
        atBuf[sLen++] = i;
        if (sLen < need) atBuf[sLen++] = i;
        if (sLen < need) atBuf[sLen++] = i;
      }
    }
  }
  return atBuf;
}

/** Folded index spans [from, to) as ranges of the original text, merged where they touch. */
function spans(t: Folded, parts: [number, number][]): [number, number][] {
  if (parts.length === 0) return [];
  const ordered =
    parts.length > 1 ? [...parts].sort((x, y) => x[0] - y[0]) : parts;
  let maxB = 0;
  for (let i = 0; i < ordered.length; i++)
    if (ordered[i][1] > maxB) maxB = ordered[i][1];
  const at = t.at ?? fillAsciiAt(t.src, maxB);
  const out: [number, number][] = [];
  for (let i = 0; i < ordered.length; i++) {
    const [a, b] = ordered[i];
    const r0 = at[a];
    const r1 = at[b - 1] + 1;
    const last = out.length > 0 ? out[out.length - 1] : undefined;
    if (last && r0 <= last[1]) {
      if (r1 > last[1]) last[1] = r1;
    } else out.push([r0, r1]);
  }
  return out;
}

const scored = (
  tier: number,
  penalty: number,
  t: Folded,
  parts: [number, number][],
): Match => ({
  score: tier * 10000 - penalty * 100 - Math.min(t.s.length, 99),
  ranges: spans(t, parts),
});

/** Whether `[p, p + len)` does not overlap any existing span in `used`. */
function freeSpan(used: [number, number][], p: number, len: number): boolean {
  for (let i = 0; i < used.length; i++)
    if (p + len > used[i][0] && p < used[i][1]) return false;
  return true;
}

/** Places each query word at a word start of the text, in any order and without overlap. */
function atWordStarts(words: string[], t: Folded): [number, number][] | null {
  const used: [number, number][] = [];
  const starts = t.starts;
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    let found = -1;
    for (let si = 0; si < starts.length; si++) {
      const p = starts[si];
      if (t.s.startsWith(w, p) && freeSpan(used, p, w.length)) {
        found = p;
        break;
      }
    }
    if (found < 0) return null;
    used.push([found, found + w.length]);
  }
  return used;
}

/** The query's letters in order (initials such as `bb` for Breaking Bad), as runs of the text. */
function inOrder(q: string, t: Folded): [number, number][] | null {
  const s = t.s;
  const runs: [number, number][] = [];
  let from = 0;
  let runStart = -1;
  let runEnd = -1;
  for (let i = 0; i < q.length; i++) {
    const j = s.indexOf(q[i], from);
    if (j < 0) return null;
    if (runEnd === j) runEnd = j + 1;
    else {
      if (runStart >= 0) runs.push([runStart, runEnd]);
      runStart = j;
      runEnd = j + 1;
    }
    from = j + 1;
  }
  if (runStart >= 0) runs.push([runStart, runEnd]);
  return runs;
}

/** Each query word somewhere in the text, in any order and without overlap. */
function inside(words: string[], t: Folded): [number, number][] | null {
  const used: [number, number][] = [];
  const s = t.s;
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    let p = s.indexOf(w);
    while (p >= 0 && !freeSpan(used, p, w.length)) p = s.indexOf(w, p + 1);
    if (p < 0) return null;
    used.push([p, p + w.length]);
  }
  return used;
}

/** The typos a query word may have: none in short words, where one would match almost anything. */
const budget = (w: string) => (w.length >= 9 ? 2 : w.length >= 5 ? 1 : 0);

/** Whether `diff` has strictly more than `max` (0, 1 or 2) set bits. */
function exceedsMask(diff: number, max: number): boolean {
  if (diff === 0) return false;
  if (max === 0) return true;
  diff &= diff - 1;
  if (diff === 0) return false;
  if (max === 1) return true;
  return (diff & (diff - 1)) !== 0;
}

/** Unicode fallback for `tooManyMissing` when `w` or `s[from..end)` has non-ASCII code points. */
function tooManyMissingUnicode(
  w: string,
  s: string,
  from: number,
  end: number,
  max: number,
): boolean {
  const have = new Map<number, number>();
  for (let k = from; k < end; k++) {
    const c = s.charCodeAt(k);
    have.set(c, (have.get(c) ?? 0) + 1);
  }
  let missing = 0;
  for (let i = 0; i < w.length; i++) {
    const c = w.charCodeAt(i);
    const n = have.get(c) ?? 0;
    if (n > 0) have.set(c, n - 1);
    else if (++missing > max) return true;
  }
  return false;
}

/** Whether `s[from..end)` lacks more than `max` letters of `w` (each counted with multiplicity). */
function tooManyMissing(
  w: string,
  s: string,
  from: number,
  end: number,
  max: number,
): boolean {
  for (let k = from; k < end; k++) {
    const c = s.charCodeAt(k);
    if (c >= 128) {
      for (let r = from; r < k; r++) asciiHave[s.charCodeAt(r)] = 0;
      return tooManyMissingUnicode(w, s, from, end, max);
    }
    asciiHave[c]++;
  }
  let missing = 0;
  let nonAscii = false;
  for (let i = 0; i < w.length; i++) {
    const c = w.charCodeAt(i);
    if (c >= 128) {
      nonAscii = true;
      break;
    }
    const n = asciiHave[c];
    if (n > 0) asciiHave[c] = n - 1;
    else if (++missing > max) break;
  }
  for (let k = from; k < end; k++) asciiHave[s.charCodeAt(k)] = 0;
  if (nonAscii) return tooManyMissingUnicode(w, s, from, end, max);
  return missing > max;
}

/**
 * The fewest edits (a letter added, dropped, changed, or two swapped) that turn `w` into the
 * start of `s` at `from`, and how long that start is, packed as `(edits << 16) | length`;
 * -1 beyond the word's budget.
 */
function typosAt(w: string, s: string, from: number): number {
  const wLen = w.length;
  const max = budget(w);
  if (max === 0) return s.startsWith(w, from) ? wLen : -1;
  const avail = s.length - from;
  if (avail < wLen - max) return -1;
  // With at most `max` edits, at least one of the first `max + 1` letters of `w` must match one of the first `max + 1` of `s[from..]`.
  const w0 = w.charCodeAt(0);
  const w1 = w.charCodeAt(1);
  const t0 = s.charCodeAt(from);
  const t1 = s.charCodeAt(from + 1);
  if (max === 1) {
    if (w0 !== t0 && w1 !== t1 && w0 !== t1 && w1 !== t0) return -1;
  } else {
    const w2 = w.charCodeAt(2);
    const t2 = s.charCodeAt(from + 2);
    if (
      w0 !== t0 &&
      w0 !== t1 &&
      w0 !== t2 &&
      w1 !== t0 &&
      w1 !== t1 &&
      w1 !== t2 &&
      w2 !== t0 &&
      w2 !== t1 &&
      w2 !== t2
    )
      return -1;
  }
  const tLen = avail < wLen + max ? avail : wLen + max;
  // Each edit puts at most one missing letter right, so more missing letters than edits cannot match: most starts end here.
  if (tooManyMissing(w, s, from, from + tLen, max)) return -1;
  // dp[i * cols + j]: edits between w[0, i) and s[from, from + j), the optimal string alignment distance.
  const cols = tLen + 1;
  const need = (wLen + 1) * cols;
  if (need > dpBuf.length) {
    let cap = dpBuf.length;
    while (cap < need) cap <<= 1;
    dpBuf = new Uint16Array(cap);
  }
  for (let j = 0; j <= tLen; j++) dpBuf[j] = j;
  let prevRowMin = 0;
  for (let i = 1; i <= wLen; i++) {
    const row = i * cols;
    const prev = row - cols;
    dpBuf[row] = i;
    let rowMin = i;
    const wc = w.charCodeAt(i - 1);
    const wcPrev = i > 1 ? w.charCodeAt(i - 2) : -1;
    for (let j = 1; j <= tLen; j++) {
      const tc = s.charCodeAt(from + j - 1);
      let v = dpBuf[prev + j] + 1;
      const ins = dpBuf[row + j - 1] + 1;
      if (ins < v) v = ins;
      const sub = dpBuf[prev + j - 1] + (wc === tc ? 0 : 1);
      if (sub < v) v = sub;
      if (
        i > 1 &&
        j > 1 &&
        wc === s.charCodeAt(from + j - 2) &&
        wcPrev === tc
      ) {
        const tr = dpBuf[prev - cols + j - 2] + 1;
        if (tr < v) v = tr;
      }
      dpBuf[row + j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max && prevRowMin >= max) return -1;
    prevRowMin = rowMin;
  }
  const lastRow = wLen * cols;
  let bestEdits = max + 1;
  let bestLen = 0;
  for (let j = 1; j <= tLen; j++) {
    const e = dpBuf[lastRow + j];
    if (e < bestEdits) {
      bestEdits = e;
      bestLen = j;
    }
  }
  return bestEdits <= max ? (bestEdits << 16) | bestLen : -1;
}

/** Whether a single query word matches any word start of `t` within its typo budget. */
function hasTypoWord(w: string, wMask: number, t: Folded): boolean {
  const max = budget(w);
  if (max === 0 || exceedsMask(wMask & ~t.mask, max)) return false;
  const starts = t.starts;
  for (let si = 0; si < starts.length; si++)
    if (typosAt(w, t.s, starts[si]) >= 0) return true;
  return false;
}

/** Each query word at a word start of the text with at most its typos, in any order and without overlap. */
function withTypos(
  words: string[],
  wordMasks: number[],
  t: Folded,
): { edits: number; parts: [number, number][] } | null {
  const parts: [number, number][] = [];
  let edits = 0;
  const starts = t.starts;
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    const max = budget(w);
    if (exceedsMask(wordMasks[wi] & ~t.mask, max)) return null;
    let bestEdits = max + 1;
    let bestAt = -1;
    let bestLen = 0;
    for (let si = 0; si < starts.length; si++) {
      const p = starts[si];
      if (!freeSpan(parts, p, w.length)) continue;
      const m = typosAt(w, t.s, p);
      if (m >= 0) {
        const e = m >>> 16;
        if (e < bestEdits) {
          bestEdits = e;
          bestAt = p;
          bestLen = m & 0xffff;
          if (e === 0) break;
        }
      }
    }
    if (bestAt < 0) return null;
    edits += bestEdits;
    parts.push([bestAt, bestAt + bestLen]);
  }
  return { edits, parts };
}

/** How `query` matches `text`, or null when it does not. */
function match(q: Folded, t: Folded): Match | null {
  if (q.s === "") return { score: 0, ranges: [] };
  const { words, wordMasks } = wordsOf(q);
  if ((q.mask & ~t.mask) === 0) {
    if (t.s === q.s) return scored(EXACT, 0, t, [[0, t.s.length]]);
    if (t.s.startsWith(q.s)) return scored(PREFIX, 0, t, [[0, q.s.length]]);
    const starts = atWordStarts(words, t);
    if (starts) return scored(WORD_START, 0, t, starts);
    // Fewer, longer runs read as a better match: a substring beats scattered letters.
    const ordered = inOrder(q.s, t);
    if (ordered) return scored(SUBSEQUENCE, ordered.length - 1, t, ordered);
    const within = inside(words, t);
    if (within) return scored(SUBSEQUENCE, within.length, t, within);
  }
  const typos = withTypos(words, wordMasks, t);
  if (typos) return scored(TYPO, typos.edits, t, typos.parts);
  return null;
}

/**
 * Whether every word of a filter's free text is in one of `haystacks`: as it is, or with
 * a typo or two in a longer word. Words match on their own, in any order, and never as
 * letters scattered across a line, which would match almost anything. Empty text matches.
 */
export function matchText(text: string, haystacks: readonly string[]): boolean {
  return matchFolded(fold(text), haystacks.map(fold));
}

/** `text` and the haystacks as `matchText` reads them, so a list that is filtered on every keystroke folds each row once. */
export type FoldedText = Folded;
export const foldText = fold;

/** `matchText` on text and haystacks already folded by `foldText`. */
export function matchFolded(
  text: FoldedText,
  hay: readonly FoldedText[],
): boolean {
  const { words, wordMasks } = wordsOf(text);
  for (let wi = 0; wi < words.length; wi++) {
    const w = words[wi];
    const wm = wordMasks[wi];
    let ok = false;
    for (let hi = 0; hi < hay.length; hi++) {
      const h = hay[hi];
      if (((wm & ~h.mask) === 0 && h.s.includes(w)) || hasTypoWord(w, wm, h)) {
        ok = true;
        break;
      }
    }
    if (!ok) return false;
  }
  return true;
}

/**
 * The items that match `query` on any of their `fields`, best first; equal matches keep
 * their order. `field` is the index of the field that matched best. An empty query keeps
 * every item.
 */
export function rank<T>(
  query: string,
  items: readonly T[],
  fields: (item: T) => readonly string[],
): { item: T; field: number; match: Match }[] {
  const q = fold(query);
  const out: { item: T; field: number; match: Match }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const fs = fields(item);
    let bestField = -1;
    let bestMatch: Match | null = null;
    for (let f = 0; f < fs.length; f++) {
      const m = match(q, fold(fs[f]));
      if (m && (!bestMatch || m.score > bestMatch.score)) {
        bestField = f;
        bestMatch = m;
      }
    }
    if (bestMatch) out.push({ item, field: bestField, match: bestMatch });
  }
  return out.sort((a, b) => b.match.score - a.match.score);
}
