import type { Episode } from "../api/queries";

/**
 * An episode's title in the Primary Language, with the original title beneath
 * it, smaller, when the two differ (as the Library list does for Titles). An
 * episode without a title shows as TBA; a Placeholder Episode says why.
 */
export function EpisodeName({ episode }: { episode: Episode }) {
  const primary = episode.primary_name || episode.name;
  if (!primary)
    return (
      <span
        className="min-w-0 truncate"
        title={episode.placeholder ? "Not listed on TheTVDB yet" : undefined}
      >
        TBA
      </span>
    );
  const original = episode.name;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{primary}</span>
      {original && original !== primary && (
        <span className="text-xs truncate text-muted-foreground">
          {original}
        </span>
      )}
    </span>
  );
}
