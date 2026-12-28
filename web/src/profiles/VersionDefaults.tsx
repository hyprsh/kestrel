import { Fragment } from "react";
import { ApiError, useProfiles } from "../api/queries";
import { useSaveVersionDefaults, useVersionDefaults } from "../api/settings";
import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { SkeletonRows } from "../loading";
import { useReport } from "../toasts";
import { resolutions, resolutionName } from "./recipe";

const kinds = [
  { kind: "movie", name: "Movies" },
  { kind: "series", name: "Series" },
] as const;

export const declaredDefaultsNote = (
  <Note size="small">
    The Config File sets the Version defaults, so they cannot be changed here.
    Change the file and restart Kestrel instead.
  </Note>
);

/**
 * The Profile a new Movie and a new Series get for their HD and their UHD Version, or none. A change saves at once. Only
 * the enabled Profiles of that resolution that back the kind are offered.
 */
export function VersionDefaultsForm() {
  const profiles = useProfiles();
  const defaults = useVersionDefaults();
  const save = useSaveVersionDefaults();
  const report = useReport();
  if (profiles.isError || defaults.isError)
    return (
      <Note variant="error" size="small">
        Could not load the Version defaults.
      </Note>
    );
  if (!profiles.data || !defaults.data) return <SkeletonRows count={2} />;
  const declared = defaults.data.from_config_file;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid max-w-md grid-cols-[4rem_1fr_1fr] items-center gap-x-3 gap-y-2">
        <span />
        {kinds.map(({ kind, name }) => (
          <span key={kind} className="text-[13px]/4 text-muted-foreground">
            {name}
          </span>
        ))}
        {resolutions.map((resolution) => (
          <Fragment key={resolution}>
            <span className="text-sm">{resolutionName[resolution]}</span>
            {kinds.map(({ kind, name }) => (
              <Select
                size="small"
                key={kind}
                aria-label={`${resolutionName[resolution]} default for ${name}`}
                value={defaults.data[kind][resolution] ?? ""}
                disabled={declared || save.isPending}
                onChange={(e) =>
                  void report(
                    save.mutateAsync({
                      [kind]: { [resolution]: e.target.value || null },
                    }),
                    {
                      done: `Saved the ${resolutionName[resolution]} default for ${name}`,
                    },
                  )
                }
              >
                <option value="">None</option>
                {profiles.data
                  .filter(
                    (p) =>
                      p.enabled &&
                      p.resolution === resolution &&
                      p.kinds.includes(kind),
                  )
                  .map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
              </Select>
            ))}
          </Fragment>
        ))}
      </div>
      {save.isError && (
        <Note variant="error" size="small">
          {save.error instanceof ApiError &&
          (save.error.status === 422 || save.error.status === 409)
            ? save.error.message
            : "Could not save. Try again."}
        </Note>
      )}
      {declared && declaredDefaultsNote}
    </div>
  );
}
