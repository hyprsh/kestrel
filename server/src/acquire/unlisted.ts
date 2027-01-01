// What searching does about episodes a Release names before TheTVDB lists them. Which qualify is the Library's rule.
import type { History } from "../history/history.ts";
import { unlistedOf } from "../library/rules.ts";
import type { ParsedRelease } from "../release/types.ts";
import type { Input, Rejection } from "./decide.ts";
import { inScope, type Scope } from "./episodes.ts";
import { namedEpisodes } from "./named.ts";
import type { Subject } from "./subject.ts";

function unlisted(subject: Subject, p: ParsedRelease, now: number) {
  const named = namedEpisodes(p);
  if (!named) return null;
  const { series_monitor, monitor_specials } = subject.title;
  const listed = subject.episodes.map((e) => ({
    season: e.season,
    number: e.number,
    placeholder: e.placeholderAt !== null,
  }));
  const series = {
    mode: series_monitor ?? "none",
    specials: monitor_specials === 1,
    seasons: subject.seasons,
  };
  return {
    season: named.season,
    ...unlistedOf(series, listed, named.season, named.numbers, now),
  };
}

/** The rejection a Release gets by hand for naming unlisted episodes that do not qualify for a Placeholder Episode. */
export function unlistedReasons(
  subject: Subject,
  p: ParsedRelease,
  now: number,
): Rejection[] {
  const why = unlisted(subject, p, now)?.why;
  return why === "not_listed"
    ? ["episode_not_listed"]
    : why === "season_not_listed"
      ? ["season_not_listed"]
      : [];
}

/**
 * Gives each Version of the input a unit for every unlisted episode a candidate names that qualifies, and marks the
 * candidates naming one that does not. A scope narrowed to episodes takes in no unlisted one.
 */
export function planUnlisted(
  input: Input,
  subject: Subject,
  scope: Scope,
  now: number,
): void {
  const found = new Map<string, { season: number; episode: number }>();
  for (const c of input.candidates) {
    const u = unlisted(subject, c.parsed, now);
    // Set both ways: the candidate may be a cached one, judged when the episodes were others.
    c.unqualified = !!u && u.why !== "qualifies";
    if (!u || c.unqualified) continue;
    if (
      scope.episodeIds?.length ||
      !inScope({ season: scope.season }, { id: 0, season: u.season })
    )
      continue;
    for (const episode of u.numbers)
      found.set(`${u.season}:${episode}`, { season: u.season, episode });
  }
  for (const v of input.versions) {
    // A UHD Version that takes no new episodes takes no unlisted one either.
    if (v.resolution === "uhd" && subject.title.uhd_new_episodes !== 1)
      continue;
    // Nor one of a season it was dropped for.
    const dropped = new Set(
      subject.seasons.flatMap((s) =>
        s.dropped === v.resolution ? [s.number] : [],
      ),
    );
    v.units = [
      ...v.units,
      ...[...found.values()]
        .filter((ref) => !dropped.has(ref.season))
        .map((ref) => ({
          ...ref,
          held: null,
          unlisted: true,
        })),
    ];
  }
}

export interface PlaceholderDeps {
  library: {
    addPlaceholders(
      titleId: number,
      places: { season: number; number: number }[],
    ): void;
  };
  history: History;
}

/** Adds a Placeholder Episode for each place the Series has none, so that a Grab can cover it. True if it added any. */
export function createPlaceholders({ library, history }: PlaceholderDeps) {
  return (
    subject: Subject,
    name: string,
    places: { season: number; number: number }[],
  ): boolean => {
    const missing = places.filter(
      (p) =>
        !subject.episodes.some(
          (e) => e.season === p.season && e.number === p.number,
        ),
    );
    if (!missing.length) return false;
    library.addPlaceholders(subject.title.id, missing);
    for (const { season, number } of missing) {
      const code = `S${String(season).padStart(2, "0")}E${String(number).padStart(2, "0")}`;
      history.record({
        kind: "placeholder_added",
        titleId: subject.title.id,
        message: `Added a Placeholder Episode for ${code}`,
        reason: `${name} names ${code}, which TheTVDB does not list yet`,
      });
    }
    return true;
  };
}

export type Placeholders = ReturnType<typeof createPlaceholders>;
