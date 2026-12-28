// How titles are spelled in release names.

const plain: Record<string, string> = {
  ä: "ae",
  ö: "oe",
  ü: "ue",
  Ä: "Ae",
  Ö: "Oe",
  Ü: "Ue",
  ß: "ss",
  ø: "o",
  Ø: "O",
  œ: "oe",
  Œ: "Oe",
  æ: "ae",
  Æ: "Ae",
};

/** Spells accented letters the way release names do (ü as ue, é as e). */
const transliterate = (s: string) =>
  s
    .replace(/[äöüÄÖÜßøØœŒæÆ]/g, (c) => plain[c]!)
    .normalize("NFD")
    // Only Latin letters lose their marks: in other scripts they make another word.
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC");

/** The names an indexer is searched for as text: each as written, then transliterated, without repeats. */
export function searchTitles(...names: string[]): string[] {
  const out = new Map<string, string>();
  for (const name of [...names, ...names.map(transliterate)]) {
    const s = name.trim();
    if (s && !out.has(s.toLowerCase())) out.set(s.toLowerCase(), s);
  }
  return [...out.values()];
}

/** A title as lower-case words, for comparing a Release's parsed title with a Title's names. */
export const normalize = (s: string) =>
  transliterate(s.toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ");
