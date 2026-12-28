import { size } from "./bits";
import { importedOn, EndOfPath } from "./EpisodeFilePopover";
import { ReleaseFacts, type Row } from "./ReleaseFacts";
import { Button } from "../components/Button";
import { Modal } from "../components/Modal";
import { type TitleVersion } from "./slots";

type File = NonNullable<TitleVersion["file"]>;

/** A Movie Version's File Details…: what is known of the file it holds (Quality, Video, Audio, Score and its Custom Formats, Size, Imported, Path). */
export function MovieFileDetails({
  name,
  file: f,
  onClose,
}: {
  name: string;
  file: File;
  onClose: () => void;
}) {
  const on = importedOn(f.imported_at);
  const extra: Row[] = [];
  if (on) extra.push(["Imported", on]);
  extra.push([
    "Path",
    <EndOfPath
      key="path"
      path={f.path}
      className="font-mono text-xs text-muted-foreground"
    />,
  ]);
  return (
    <Modal
      open

      title={`${name} File Details`}
      onClose={onClose}
      actions={
        <Button variant="secondary" size="small" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <ReleaseFacts
          facts={{
            ...f,
            size: size(f.size),
            group: f.release_group,
            formats: f.custom_formats.map((c) => ({
              name: c.name,
              points: c.score,
            })),
          }}
          extra={extra}
        />
        {f.misfit && (
          <span className="text-xs text-destructive">
            No longer fits this Profile
          </span>
        )}
      </div>
    </Modal>
  );
}
