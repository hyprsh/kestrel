/**
 * Lower-cases and drops accents and punctuation, reading "&" as "and": "Amélie & the Spider-Man's" is
 * "amelie and the spider mans".
 */
export function fold(s: string): string {
  return s
    .replaceAll("&", " and ")
    .normalize("NFD")
    .replace(/[\p{Mn}'’`]/gu, "")
    .replace(/[^\p{L}\p{Nd}]+/gu, " ")
    .trim()
    .toLowerCase();
}
