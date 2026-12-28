/** Reading Bun.XML's compact shape by local name, whatever prefix the indexer used. */

export type Node = Bun.XML.Value;

/** The children called `name`, with or without a namespace prefix. */
export function children(node: Node | undefined, name: string): Node[] {
  if (typeof node !== "object") return [];
  return Object.entries(node).flatMap(([key, value]): Node[] =>
    key[0] !== "@" && key.slice(key.indexOf(":") + 1) === name
      ? [value].flat()
      : [],
  );
}

export const child = (node: Node | undefined, name: string): Node | undefined =>
  children(node, name)[0];

export function textIn(node: Node | undefined): string {
  if (typeof node !== "object") return (node ?? "").trim();
  const text = node["#text"];
  return typeof text === "string" ? text.trim() : "";
}

export function attribute(node: Node | undefined, name: string): string {
  const value = typeof node === "object" ? node[`@${name}`] : undefined;
  return typeof value === "string" ? value : "";
}

/** The local name of the root element, or "" when `text` does not start like XML. Reads no further than that name. */
export function rootName(text: string): string {
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  for (;;) {
    const open = text.indexOf("<", at);
    // Only space may come between the prolog's parts.
    if (open < 0 || text.slice(at, open).trim() !== "") return "";
    at = open;
    const next = text[at + 1];
    if (next !== "?" && next !== "!") break;
    let end = next === "?" ? "?>" : "-->";
    if (next === "!" && !text.startsWith("<!--", at)) {
      // A DOCTYPE, which may carry declarations in brackets.
      const close = text.indexOf(">", at);
      if (close < 0) return "";
      end = text.slice(at, close).includes("[") ? "]>" : ">";
    }
    const found = text.indexOf(end, at + 2);
    if (found < 0) return "";
    at = found + end.length;
  }
  const name =
    /^<([A-Za-z_][\w.:-]*)/.exec(text.slice(at, at + 200))?.[1] ?? "";
  return name.slice(name.indexOf(":") + 1);
}

/** The root element of `text`, or null when it does not parse. */
export function parseXml(text: string): Node | null {
  try {
    return Object.values(Bun.XML.parse(text.trim()))[0] ?? null;
  } catch {
    return null;
  }
}
