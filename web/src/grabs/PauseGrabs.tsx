// The "Automatic Grabs" switch (Settings, Downloads): the inverse of the Pause Grabs setting.
import { SettingRow } from "../components/SettingRow";
import { Note } from "../components/Note";
import { ApiError } from "../api/queries";
import { usePauseGrabs, useSavePauseGrabs } from "../api/settings";
import { SettingsCard } from "../layout/SettingsPage";
import { SkeletonForm } from "../loading";
import { Toggle } from "../components/Toggle";

/** On means Kestrel grabs what fits on its own; off pauses Grabs (`pause_grabs`). It applies at once, as it always did. */
export function AutomaticGrabsRow() {
  const { data } = usePauseGrabs();
  const save = useSavePauseGrabs();
  if (!data) return <SkeletonForm rows={1} />;
  return (
    <>
      <SettingsCard>
        <SettingRow
          label="Grab automatically"
          help="Search passes grab what fits. Turn it off, for example after a large Adoption, to look first: searches keep running and Wanted and Upgrade candidates still show up, but nothing is sent to the download client on its own. A Release you grab by hand still goes through."
        >
          <Toggle
            checked={!data.paused}
            disabled={save.isPending || data.from_config_file}
            onChange={(on) => save.mutate({ paused: !on })}
          />
        </SettingRow>
      </SettingsCard>
      {data.from_config_file && (
        <Note size="small">
          The Config File sets this switch, so it cannot be changed here. Change
          the file and restart Kestrel instead.
        </Note>
      )}
      {save.isError && (
        <Note variant="error" size="small">
          {save.error instanceof ApiError
            ? save.error.message
            : "Could not save."}
        </Note>
      )}
    </>
  );
}
