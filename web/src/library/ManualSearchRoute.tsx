// Manual search at its own address ("/library/12/search?version=4&scope=S05"): the page that replaces a Title's page, resolved from
// the address alone so a reload, a link or the Back button lands on it. The address names the Title, its Version and the scope code;
// the Slot, the Profile and the episodes' ids come from the Title.
import { Note } from "../components/Note";
import { ArrowLeft } from "lucide-react";
import { useMemo } from "react";
import {
  useEpisodes,
  useProfiles,
  useTitle,
  type Episode,
  type EpisodeScope,
} from "../api/queries";
import type { ManualSearchAt } from "../place";
import { useSlotNames, slotVersions, cellOf } from "./slots";
import { episodeCode, seasonName } from "./episodes";
import { ManualSearch } from "./ManualSearch";
import { Button } from "../components/Button";
import { Skeleton } from "../components/Skeleton";

/** The season and episode numbers a scope code names. */
function parseScope(code: string): { season: number; numbers: number[] } {
  const [head, ...rest] = code.toUpperCase().split(",");
  const m = /^S(\d+)(?:E(\d+))?$/.exec(head)!;
  const numbers = [m[2], ...rest.map((r) => r.replace(/^E/, ""))]
    .filter((n): n is string => !!n)
    .map(Number);
  return { season: Number(m[1]), numbers };
}

/** Whether resolving the scope needs the Series' episodes (it names some). */
const namesEpisodes = (code: string | null) =>
  code !== null && code.includes("E");

/** The request body and the words for a scope code, once the episodes it names are known (`episodes` may be empty for a season). */
function resolveScope(
  code: string,
  episodes: Episode[],
): { body: EpisodeScope; label: string } {
  const { season, numbers } = parseScope(code);
  if (numbers.length === 0)
    return { body: { season }, label: seasonName(season) };
  const found = numbers
    .map((n) => episodes.find((e) => e.season === season && e.number === n))
    .filter((e): e is Episode => !!e);
  if (found.length === 0)
    return { body: { season }, label: seasonName(season) };
  return {
    body: { season, episode_ids: found.map((e) => e.id) },
    // A few by their codes ("S01E02, S01E03"), more by their number.
    label:
      found.length <= 3
        ? found.map(episodeCode).join(", ")
        : `${seasonName(season)} · ${found.length} episodes`,
  };
}

/** The episodes of the season, or the ones chosen of it, that the Version still wants. */
const wantedIn = (
  episodes: Episode[],
  { season, episode_ids }: EpisodeScope,
  slot: string,
) =>
  episodes.filter(
    (e) =>
      e.season === season &&
      (!episode_ids || episode_ids.includes(e.id)) &&
      cellOf(e, slot)?.state === "wanted",
  ).length;

function Gone({ children, onBack }: { children: string; onBack: () => void }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-start gap-3 p-4 sm:px-8 sm:py-6">
      <Button
        variant="tertiary"
        size="small"
        prefix={<ArrowLeft />}
        onClick={onBack}
      >
        Back
      </Button>
      <Note variant="error" size="small">
        {children}
      </Note>
    </div>
  );
}

/** Manual search for the Version the address names. `titleName` is the Title's name from the list, which is already loaded. */
export function ManualSearchRoute({
  at,
  titleName,
  onBack,
}: {
  at: ManualSearchAt;
  titleName: string;
  onBack: () => void;
}) {
  const title = useTitle(at.titleId);
  const profiles = useProfiles();
  const slots = useSlotNames();
  const needsEpisodes = namesEpisodes(at.scope);
  const episodes = useEpisodes(at.titleId, at.scope !== null);
  const version = (title.data ? slotVersions(title.data) : []).find(
    (v) => v.id === at.versionId,
  );
  const scope = useMemo(
    () =>
      at.scope && (!needsEpisodes || episodes.data)
        ? resolveScope(at.scope, episodes.data ?? [])
        : undefined,
    [at.scope, needsEpisodes, episodes.data],
  );
  if (title.isError || episodes.isError)
    return <Gone onBack={onBack}>Could not load this Title.</Gone>;
  if (title.data && !version)
    return <Gone onBack={onBack}>This Version is gone.</Gone>;
  if (!version || (at.scope && !scope) || profiles.isPending) {
    return (
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:px-8 sm:py-6">
        <p role="status" className="sr-only">
          Loading
        </p>
        <Skeleton width="40%" height={32} />
        <Skeleton height={120} />
      </div>
    );
  }
  const profile = profiles.data?.find((p) => p.key === version.profile_key);
  return (
    <ManualSearch
      key={`${at.versionId} ${at.scope ?? ""}`}
      titleName={titleName}
      slotLabel={slots.name(version.slot)}
      profileName={profile?.name ?? version.profile_key}
      version={{ titleId: at.titleId, resolution: version.slot }}
      // What no download is on its way to fill yet. Read live, so a Grab made here takes off it.
      wanted={
        scope
          ? wantedIn(episodes.data ?? [], scope.body, version.slot)
          : version.coverage
            ? version.coverage.wanted - version.coverage.downloading
            : Number(version.state === "wanted")
      }
      scope={scope}
      onBack={onBack}
    />
  );
}
