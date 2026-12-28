import { useState } from "react";
import { useMoveTitle } from "../api/titleActions";
import type { TitleDetail } from "../api/queries";
import { useRootFolders } from "../api/settings";
import { useReport } from "../toasts";
import { Note } from "../components/Note";
import { RadioGroup, RadioGroupItem } from "../components/RadioGroup";
import {
  Modal,
  ModalAction,
  ModalActions,
  ModalBody,
  ModalHeader,
  ModalTitle,
} from "../components/Modal";

/**
 * "Move" (in the Title actions' "…" menu): puts the Title in another of its
 * kind's Root folders. The picker lists them with the current one marked; the
 * folder keeps its name, and the API refuses (with a reason shown here) when the
 * target is on another filesystem, already holds a folder of that name, or an
 * Import into the Title is running.
 */
export function MoveTitle({
  title,
  onClose,
}: {
  title: TitleDetail;
  onClose: () => void;
}) {
  const roots = useRootFolders();
  const move = useMoveTitle(title.id);
  const report = useReport();
  const [picked, setPicked] = useState(title.root_folder);
  const folders = roots.data
    ? roots.data[title.kind === "series" ? "series" : "movies"]
    : [];
  const name = `move-${title.id}`;
  const confirm = () => {
    onClose();
    void report(move.mutateAsync(picked), {
      done: `${title.title} moved to ${picked}`,
      failed: `Could not move ${title.title}`,
    });
  };
  return (
    <Modal inline open onClose={onClose}>
      <ModalBody>
        <ModalHeader>
          <ModalTitle>Move Title</ModalTitle>
        </ModalHeader>
        <RadioGroup
          aria-label="Root folder"
          name={name}
          value={picked}
          onChange={setPicked}
          className="gap-2"
        >
          {folders.map((f) => (
            <RadioGroupItem key={f} value={f}>
              <span className="font-mono text-xs">{f}</span>
              {f === title.root_folder && (
                <>
                  {" "}
                  <span className="text-xs text-muted-foreground">
                    (current)
                  </span>
                </>
              )}
            </RadioGroupItem>
          ))}
        </RadioGroup>
        {roots.isError && (
          <div className="mt-2">
            <Note variant="error" size="small">
              Could not load the Root folders.
            </Note>
          </div>
        )}
      </ModalBody>
      <ModalActions>
        <ModalAction variant="secondary" onClick={onClose}>
          Cancel
        </ModalAction>
        <ModalAction disabled={picked === title.root_folder} onClick={confirm}>
          Move Here
        </ModalAction>
      </ModalActions>
    </Modal>
  );
}
