// "Check Usenet" on a Free up space row: asks the indexers, when pressed, what they list of this Movie or season, through
// the manual search. It grabs and ticks nothing.
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { listReleases } from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import { episodesQuery, titleQuery } from "../api/queries";
import type { Proposal } from "../api/space";
import { call } from "../api/v2";
import { Button } from "../components/Button";
import { LoadingDots } from "../components/LoadingDots";
import { bytesText } from "../format";
import { ageLong } from "../library/releaseView";
import { resolutionKeys, slotNames, type Resolution } from "../library/slots";
import { nameOf } from "./Trash";

type Answer = Reply<typeof listReleases>;
type Found = Answer["items"][number];

/** The rejections that say a Release may be of something else. Any other is about a Release of this very Title. */
const ofSomethingElse = new Set([
  "alias_only",
  "year_outside_run",
  "episode_title_mismatch",
  "season_not_listed",
  "episode_not_listed",
]);

/** What the server's parser takes out of a name before it looks for the season (`simpleTitleRegexSeries`). */
const tags =
  /(?:480|540|576|720|1080|2160)[ip]|[xh][\W_]?26[45]|DD\W?5\W1|[<>?*|]|848x480|1280x720|1920x1080|3840x2160|4096x2160|(?<![a-f0-9])(?:8|10)(?:b(?![a-z0-9])|bit)|10-bit/gi;
const extras =
  /[\W_](?:s|season|saison|series|stagione)[-_. ]?\d{1,4}[\W_]+(?:extras|subpack)/i;
/** Listed as a whole season, but with none of its episodes. As in the parser the word follows the season: there is a Series called Extras. */
const onlyExtras = (r: Found) =>
  !!r.series?.pack && extras.test(r.name.replace(tags, ""));

/** A Release of this Title for the Version asked for that Kestrel could still take, if only by hand. */
const counts = (r: Found) =>
  r.fits === "this_version" &&
  !onlyExtras(r) &&
  !r.rejections.some(
    ({ code }) => ofSomethingElse.has(code) || code === "blocklisted",
  );

const releases = (n: number) => `${n} ${n === 1 ? "Release" : "Releases"}`;

/** What an answer comes to, in words; `season` is null for a Movie. */
export function verdict(
  { items, failures, indexers_asked }: Answer,
  season: number | null,
  now = Date.now(),
): { text: string; found: boolean } {
  const of = items.filter(counts);
  // A pack that starts at an earlier season does not say where it ends.
  const several = (r: Found) => !!r.series?.pack && r.series.season !== season;
  const whole =
    season === null ? of : of.filter((r) => r.series?.pack && !several(r));
  const packs = season === null ? 0 : of.filter(several).length;
  const parts = of.length - whole.length - packs;
  const silent = [...new Set(failures.map((f) => f.indexer))].join(", ");

  let text: string;
  if (whole.length) {
    const many = whole.length > 1;
    const dates = whole.flatMap((r) => r.published_at ?? []).sort();
    const largest = Math.max(...whole.map((r) => r.size));
    text = [
      `${releases(whole.length)} found`,
      dates.length &&
        `${many ? "newest " : ""}${ageLong(dates.at(-1)!, now)} old`,
      largest > 0 && `${many ? "largest " : ""}${bytesText(largest)}`,
    ]
      .filter(Boolean)
      .join(", ");
  } else if (of.length) {
    text = `No Release of the whole season found, only ${[
      parts && `single episodes or parts of it (${releases(parts)})`,
      packs &&
        `packs of several seasons that may not hold it (${releases(packs)})`,
    ]
      .filter(Boolean)
      .join(" and ")}`;
  } else if (silent)
    return {
      text: `Not known: not every indexer answered (${silent}).`,
      found: false,
    };
  else if (!indexers_asked)
    return { text: "Not known: no indexer was asked.", found: false };
  else return { text: "Nothing found.", found: false };
  return {
    text: `${text}.${silent ? ` Not every indexer answered (${silent}).` : ""}`,
    found: true,
  };
}

/** The Versions whose files would go. */
async function versionsOf(
  client: QueryClient,
  { title_id, season, copy }: Proposal,
): Promise<Resolution[]> {
  if (copy) return [copy];
  if (season === null) {
    const { versions } = await client.fetchQuery(titleQuery(title_id));
    return resolutionKeys.filter((v) => versions[v]?.file);
  }
  const episodes = await client.fetchQuery(episodesQuery(title_id));
  return resolutionKeys.filter((v) =>
    episodes.some((e) => e.season === season && e.versions[v]?.file),
  );
}

export function CheckUsenet({ proposal }: { proposal: Proposal }) {
  const client = useQueryClient();
  const { title_id, season, copy } = proposal;
  const check = useQuery({
    queryKey: ["releases", "usenet", title_id, season, copy],
    // Only when pressed.
    enabled: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const out: { version: Resolution; text: string; found: boolean }[] = [];
      // One after the other: what the indexers answered for the first is used for the second.
      for (const version of await versionsOf(client, proposal)) {
        const answer = await call(listReleases, {
          params: { id: title_id, resolution: version },
          query: { season: season ?? undefined },
          signal,
        });
        out.push({ version, ...verdict(answer, season) });
      }
      return out;
    },
  });
  return (
    <div className="flex flex-col items-start gap-1 text-sm text-muted-foreground">
      <Button
        variant="secondary"
        size="tiny"
        className="mt-1.5"
        // Not disabled while it searches, so that it keeps the keyboard's focus.
        aria-busy={check.isFetching || undefined}
        aria-label={`Check Usenet for ${nameOf(proposal)}`}
        onClick={() => {
          if (!check.isFetching) void check.refetch();
        }}
      >
        Check Usenet
      </Button>
      {check.isFetching ? (
        <LoadingDots>Searching your indexers</LoadingDots>
      ) : (
        <div role="status">
          {check.error ? (
            <p>Could not check: {check.error.message}</p>
          ) : (
            check.data && (
              <>
                {check.data.map(({ version, text }) => (
                  <p key={version}>
                    {slotNames.name(version)}: {text}
                  </p>
                ))}
                {check.data.some((v) => v.found) && (
                  <p>A listed Release may no longer be complete on Usenet.</p>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}
