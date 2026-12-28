import {
  useSaveTrashSettings,
  useTrashSettings,
  useUpdateTrash,
} from "../api/settings";
import { SkeletonForm } from "../loading";
import { snapshotAge } from "../health/tiles";
import { Code } from "../components/Code";
import { Link } from "../components/Link";
import { useLatestTrashUpdate } from "../api/log";
import { useOpenPlace } from "../place";
import { useReport } from "../toasts";
import { trashStarted } from "./toasts";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";

/** The daily TRaSH check's switch, the active snapshot and "Update from TRaSH". */
export function TrashForm() {
  const settings = useTrashSettings();
  const patch = useSaveTrashSettings();
  const update = useUpdateTrash();
  const report = useReport();
  const latest = useLatestTrashUpdate().data;
  const open = useOpenPlace();
  if (!settings.data) return <SkeletonForm rows={2} />;
  const snapshot = settings.data;

  return (
    <div className="flex max-w-md flex-col gap-3">
      <Checkbox
        checked={snapshot.auto_update}
        disabled={patch.isPending}
        onChange={(auto_update) => patch.mutate({ auto_update })}
      >
        Check TRaSH daily and update automatically
      </Checkbox>
      <p className="text-xs text-muted-foreground">
        Using TRaSH commit <Code>{snapshot.commit.slice(0, 7)}</Code>,{" "}
        {snapshotAge(snapshot.committed_at)}.
        {latest && (
          <>
            {" "}
            <Link
              as="button"
              onClick={() => open(`/log/${latest.id}?q=kind:trash`)}
            >
              What changed
            </Link>
          </>
        )}
      </p>
      <Button
        variant="secondary"
        size="small"
        loading={update.isPending}
        onClick={() =>
          void report(update.mutateAsync(), {
            started: trashStarted,
            failed: "Update from TRaSH failed",
          })
        }
        className="self-start"
      >
        Update from TRaSH
      </Button>
    </div>
  );
}
