// Records what the pinned Radarr and Sonarr answer at /api/v3/parse for every
// name in their fixtures and in corpus-extra*.txt. Needs docker or podman:
//
//   bun scripts/record-parse.ts
import { join } from "node:path";
import { type App, apps, endpoint, pins, start, writeJson } from "./arr.ts";

const testdata = join(import.meta.dir, "../test/release/testdata");

/** Methods whose first argument is not a release name, for one app where it says so. */
const SKIP = new Set([
  "should_normalize_episode_title",
  "should_normalize_imdbid",
  "should_normalize_series_title",
  "should_not_clean_word_from_beginning_of_string",
  "should_not_parse_false_title",
  "should_not_remove_common_words_from_end_of_title",
  "should_not_remove_common_words_in_the_middle_of_word",
  "should_not_remove_from_the_beginning_of_the_title",
  "should_parse_subtitle_language",
  "should_parse_subtitle_language_english",
  "should_parse_subtitle_language_unknown",
  "should_parse_title_and_tags",
  "should_remove_common_words_from_middle_of_title",
  "should_remove_special_characters_and_casing",
  "should_replace_percent_sign_with_percent_following_numbers",
  "sonarr should_parse_quality_from_other_source",
]);

/** The names to ask about, sorted. */
export async function corpus(app: App): Promise<string[]> {
  const extra = app === "radarr" ? "corpus-extra" : "corpus-extra-series";
  const names: unknown[] = (
    await Bun.file(`${testdata}/golden/${extra}.txt`).text()
  ).split(/\r?\n/);
  for (const file of new Bun.Glob("*.json").scanSync(`${testdata}/${app}`)) {
    const { cases } = await Bun.file(`${testdata}/${app}/${file}`).json();
    for (const { method, args } of cases)
      if (!SKIP.has(method) && !SKIP.has(`${app} ${method}`))
        names.push(args[0]);
  }
  // Not paths, nor the {year} templates of Sonarr's daily tests.
  const unwanted = app === "radarr" ? /[\\\0]/ : /[\\\0{]/;
  return [...new Set(names)]
    .filter((n) => typeof n === "string")
    .filter((n) => n.trim() && !unwanted.test(n))
    .sort();
}

/** The same value with the keys of every object sorted. */
const sorted = (value: any): any =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])]),
        )
      : value;

if (import.meta.main) {
  for (const app of apps) {
    const { port: _, ...pin } = pins[app];
    const { parse } = await start(app);
    const cases = [];
    for (const title of await corpus(app)) {
      const answer = await parse(title);
      const parsed =
        answer[app === "radarr" ? "parsedMovieInfo" : "parsedEpisodeInfo"];
      cases.push({ title, parsed: sorted(parsed ?? null) });
    }
    const out = `${testdata}/golden/${app}-parse.json`;
    await writeJson(out, { [app]: { ...pin, endpoint }, cases });
    console.log(`${app}: ${cases.length} names`);
  }
  process.exit();
}
