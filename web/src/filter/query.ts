// The query syntax of a filter field, GitHub-style: `name:a,b` qualifiers next to free text. Commas mean OR, the same
// qualifier twice must match both, a leading `-` excludes, double quotes protect spaces and commas, and unknown
// qualifiers are free text. Pure functions, no DOM.

/** One qualifier a screen understands in a query: `label:bug`. */
export type Qualifier = {
  /** The word before the colon, lowercase. */
  name: string;
  /** One line for the help popover and the suggestion of the name. */
  help: string;
  /** The values it takes; without them any value is accepted, and a value not listed is a problem. */
  values?: readonly string[];
  /** Values offered as you type when any value is accepted, such as Titles. */
  suggestions?: readonly string[];
  /** Whether `-name:` is allowed. */
  excludable?: boolean;
  /** Whether `no:name` (nothing has this qualifier) is allowed. */
  none?: boolean;
};

/** A qualifier as typed. `span` is where it sits in the text. `no:label` is a term named `no`. */
export type Term = {
  name: string;
  values: string[];
  excluded: boolean;
  span: [start: number, end: number];
};

/** What a query says: its terms, its free text (the other words) and what was left out, and why. */
export type Query = {
  terms: Term[];
  text: string;
  problems: { message: string; span: [start: number, end: number] }[];
};

/** A completion for the word at the caret: the whole query after picking it, and where the caret goes. */
export type Suggestion = {
  label: string;
  text: string;
  caret: number;
  /** The range of `label` that matches what was typed. */
  match?: [start: number, end: number];
  description?: string;
  /** Reopens the list at the new caret, for a name that is followed by its values. */
  keepOpen?: boolean;
};

/** Splits on spaces outside double quotes. */
function tokens(input: string): { raw: string; start: number; end: number }[] {
  const out = [];
  let start = -1;
  let quoted = false;
  for (let i = 0; i <= input.length; i++) {
    const c = input.charAt(i);
    if (i === input.length || (!quoted && /\s/.test(c))) {
      if (start >= 0) out.push({ raw: input.slice(start, i), start, end: i });
      start = -1;
      continue;
    }
    if (start < 0) start = i;
    if (c === '"') quoted = !quoted;
  }
  return out;
}

/** Splits a qualifier's value on commas outside quotes, and drops the quotes. */
function split(raw: string): string[] {
  const out = [];
  let cur = "";
  let quoted = false;
  for (const c of raw) {
    if (c === '"') quoted = !quoted;
    else if (c === "," && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((v) => v.trim()).filter(Boolean);
}

const quoted = (v: string) =>
  /[\s,]/.test(v) ? `"${v.replace(/"/g, "")}"` : v;
const either = (v: readonly string[]) =>
  v.length < 2
    ? v.join("")
    : `${v.slice(0, -1).join(", ")} or ${v[v.length - 1]}`;
const find = (qualifiers: readonly Qualifier[], name: string) =>
  qualifiers.find((q) => q.name === name);

/** A term of a known qualifier, or null for free text. `no:` is always a term, so it is flagged where nothing can be empty. */
function termOf(
  t: { raw: string; start: number; end: number },
  qualifiers: readonly Qualifier[],
): Term | null {
  const m = /^(-?)([a-z_]+):(.*)$/i.exec(t.raw);
  if (!m) return null;
  const name = m[2]!.toLowerCase();
  if (!find(qualifiers, name) && name !== "no") return null;
  return {
    name,
    values: split(m[3]!),
    excluded: m[1] === "-",
    span: [t.start, t.end],
  };
}

export function parseQuery(
  input: string,
  qualifiers: readonly Qualifier[],
): Query {
  const terms: Term[] = [];
  const text: string[] = [];
  const problems: Query["problems"] = [];
  for (const t of tokens(input)) {
    const term = termOf(t, qualifiers);
    if (!term) {
      text.push(t.raw);
      continue;
    }
    const own = find(qualifiers, term.name);
    const q = own ?? {
      name: "no",
      help: "",
      values: qualifiers.filter((x) => x.none).map((x) => x.name),
    };
    if (term.excluded && !q.excludable) {
      problems.push({
        message: `${q.name}: cannot be excluded`,
        span: term.span,
      });
      continue;
    }
    if (!own && !q.values?.length) {
      if (term.values.length)
        problems.push({
          message: "no: no qualifier here can be empty",
          span: term.span,
        });
      continue;
    }
    const known = q.values;
    if (known) {
      for (const v of term.values.filter((v) => !known.includes(v)))
        problems.push({
          message: `${q.name}: takes ${either(known)}, not “${v}”`,
          span: term.span,
        });
      term.values = term.values.filter((v) => known.includes(v));
    }
    if (term.values.length > 0) terms.push(term);
  }
  return { terms, text: text.join(" "), problems };
}

/** What the `name:` terms that are not excluded ask for: values of one term are alternatives, two terms must both match. Null without a term. */
export function valuesOf<T = string>(
  q: Query,
  name: string,
  each?: (values: string[]) => T[],
): T[] | null {
  const sets = q.terms
    .filter((t) => t.name === name && !t.excluded)
    .map((t) => [...new Set(each ? each(t.values) : (t.values as T[]))]);
  if (sets.length === 0) return null;
  return sets.reduce((a, b) => a.filter((x) => b.includes(x)));
}

const MAX_SUGGESTIONS = 8;

/** The names to complete the word `typed` to. Only names that start with the word, so free text opens nothing. */
function nameSuggestions(
  input: string,
  caret: number,
  start: number,
  dash: string,
  typed: string,
  qualifiers: readonly Qualifier[],
): Suggestion[] {
  // The rest of the word goes too, with a colon already after the caret.
  const end = caret + /^[a-z_]*:?/i.exec(input.slice(caret))![0].length;
  return qualifiers
    .filter(
      (q) => (!dash || q.excludable) && q.name.toLowerCase().startsWith(typed),
    )
    .map((q) => {
      const label = `${dash}${q.name}:`;
      const head = input.slice(0, start) + label;
      return {
        label,
        text: head + input.slice(end),
        caret: head.length,
        match: [dash.length, dash.length + typed.length],
        description: q.help,
        keepOpen: true,
      };
    });
}

export function suggestQuery(
  input: string,
  caret: number,
  qualifiers: readonly Qualifier[],
): Suggestion[] {
  const toks = tokens(input.slice(0, caret));
  // Nothing typed yet: the names, but only when the whole query is empty.
  const token =
    input === "" ? { raw: "", start: 0, end: 0 } : toks[toks.length - 1];
  if (!token || token.end !== caret) return [];
  const m = /^(-?[a-z_]+:)(.*)$/i.exec(token.raw);
  if (!m) {
    const w = /^(-?)([a-z_]*)$/i.exec(token.raw);
    return w
      ? nameSuggestions(
          input,
          caret,
          token.start,
          w[1]!,
          w[2]!.toLowerCase(),
          qualifiers,
        )
      : [];
  }
  const q = find(
    qualifiers,
    m[1]!.replace(/^-/, "").slice(0, -1).toLowerCase(),
  );
  if (!q) return [];
  const rest = m[2]!;
  // The value being typed starts after the last comma outside quotes.
  let from = 0;
  let open = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest.charAt(i) === '"') open = !open;
    else if (rest.charAt(i) === "," && !open) from = i + 1;
  }
  const typed = rest.slice(from).replace(/^"/, "").toLowerCase();
  const chosen = split(rest.slice(0, from));
  const start = token.start + m[1]!.length + from;
  const end = caret + /^[^\s,]*/.exec(input.slice(caret))![0].length;
  const pool = (q.values ?? q.suggestions ?? []).filter(
    (v) => !chosen.includes(v) && v.toLowerCase().includes(typed),
  );
  const starts = (v: string) => v.toLowerCase().startsWith(typed);
  return [...pool.filter(starts), ...pool.filter((v) => !starts(v))]
    .slice(0, MAX_SUGGESTIONS)
    .map((value) => {
      const head = input.slice(0, start) + quoted(value);
      const at = value.toLowerCase().indexOf(typed);
      return {
        label: value,
        text: head + input.slice(end),
        caret: head.length,
        match: [at, at + typed.length],
      };
    });
}

export const termText = (
  t: Pick<Term, "name" | "values" | "excluded">,
): string =>
  `${t.excluded ? "-" : ""}${t.name}:${t.values.map(quoted).join(",")}`;

const append = (input: string, term: string) =>
  `${input.replace(/\s+$/, "")} ${term}`.replace(/^\s+/, "");
const replaceSpan = (input: string, [start, end]: Term["span"], text: string) =>
  input.slice(0, start) + text + input.slice(end);

/** Adds `value` to the term of `name` that is excluded or not, as the call says; a new term goes at the end. */
function add(
  input: string,
  name: string,
  value: string,
  excluded: boolean,
  qualifiers: readonly Qualifier[],
): string {
  const term = parseQuery(input, qualifiers).terms.find(
    (t) => t.name === name && t.excluded === excluded,
  );
  if (!term)
    return append(input, termText({ name, values: [value], excluded }));
  if (term.values.includes(value)) return input;
  return replaceSpan(
    input,
    term.span,
    termText({ ...term, values: [...term.values, value] }),
  );
}

function remove(
  input: string,
  name: string,
  value: string,
  excluded: boolean,
  qualifiers: readonly Qualifier[],
): string {
  const terms = parseQuery(input, qualifiers).terms;
  let out = input;
  // Right to left, so the spans of the terms still to edit stay where they were.
  for (let i = terms.length - 1; i >= 0; i--) {
    const t = terms[i]!;
    if (t.name !== name || t.excluded !== excluded || !t.values.includes(value))
      continue;
    out =
      t.values.length === 1
        ? withoutTerm(out, i, qualifiers)
        : replaceSpan(
            out,
            t.span,
            termText({ ...t, values: t.values.filter((v) => v !== value) }),
          );
  }
  return out;
}

export const withValue = (
  input: string,
  name: string,
  value: string,
  qualifiers: readonly Qualifier[],
): string => add(input, name, value, false, qualifiers);
export const withoutValue = (
  input: string,
  name: string,
  value: string,
  qualifiers: readonly Qualifier[],
): string => remove(input, name, value, false, qualifiers);

export function withoutTerm(
  input: string,
  index: number,
  qualifiers: readonly Qualifier[],
): string {
  const term = parseQuery(input, qualifiers).terms[index];
  if (!term) return input;
  let [start, end] = term.span;
  const before = /\s+$/.exec(input.slice(0, start));
  if (before) start -= before[0].length;
  else end += /^\s*/.exec(input.slice(end))![0].length;
  return input.slice(0, start) + input.slice(end);
}
