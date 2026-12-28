import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { useState, type ReactNode } from "react";
import type { Profile, TitleDetail } from "../api/queries";
import { usePutVersion, useRemoveTitle } from "../api/versions";
import { useVersionDefaults } from "../api/settings";
import { useReport } from "../toasts";
import {
  profilesFor,
  resolutionKeys,
  useSlotNames,
  type Resolution,
} from "./slots";
import { ApiError } from "../api/queries";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { Modal } from "../components/Modal";

/**
 * Asks before removing, in a modal that closes on confirm: the caller reports the outcome as a Toast.
 * "Also delete files" is unticked by default: removing never loses a file by accident. `children` go above it, such as what
 * a bulk removal covers. The caller shows it only while it is asked.
 */
export function RemoveConfirm({
  what,
  onConfirm,
  onCancel,
  children,
}: {
  what: string;
  onConfirm: (deleteFiles: boolean) => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const [deleteFiles, setDeleteFiles] = useState(false);
  return (
    <DestructiveActionModal
      open
      title={`Remove ${what}`}
      confirmLabel="Remove"
      description={
        <div className="flex flex-col gap-3">
          {children}
          <Checkbox checked={deleteFiles} onChange={setDeleteFiles}>
            Also delete files
          </Checkbox>
        </div>
      }
      onCancel={onCancel}
      onConfirm={() => onConfirm(deleteFiles)}
    />
  );
}

/** A Profile picker in a Modal, shown only while it is open. */
export function ProfilePicker({
  profiles,
  initial,
  label,
  busy,
  error,
  onPick,
  onCancel,
}: {
  profiles: Profile[];
  initial: string;
  label: string;
  busy: boolean;
  error?: string;
  onPick: (profile: string) => void;
  onCancel: () => void;
}) {
  const options = profiles;
  const [choice, setChoice] = useState(
    options.some((p) => p.key === initial) ? initial : (options[0]?.key ?? ""),
  );
  return (
    <Modal
      open
      size="small"
      title={label}
      onClose={onCancel}
      actions={
        <>
          <Button variant="secondary" size="small" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={busy || !choice}
            onClick={() => onPick(choice)}
          >
            Switch
          </Button>
        </>
      }
    >
      <div role="group" aria-label={label} className="flex flex-col gap-3">
        <Select
          size="small"
          aria-label="Profile"
          value={choice}
          error={error}
          onChange={(e) => setChoice(e.target.value)}
        >
          {options.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </Select>
      </div>
    </Modal>
  );
}

/** Asks before removing the whole Title; the Title actions' "…" menu opens it. */
export function RemoveTitle({
  titleId,
  onCancel,
}: {
  titleId: number;
  onCancel: () => void;
}) {
  const rm = useRemoveTitle(titleId);
  const report = useReport();
  const confirm = (d: boolean) => {
    onCancel();
    void report(rm.mutateAsync(d), {
      done: "Title removed",
      failed: "Could not remove the Title",
    });
  };
  return <RemoveConfirm what="Title" onCancel={onCancel} onConfirm={confirm} />;
}

/**
 * Adds the HD or 4K Version a Title does not keep, with a Profile of that resolution, the Version default of its kind selected.
 * The Title menu's "Add Version…" opens it, only while one is missing.
 */
export function AddVersion({
  title,
  profiles,
  onClose,
}: {
  title: TitleDetail;
  profiles: Profile[];
  onClose: () => void;
}) {
  const add = usePutVersion(title.id);
  const { data: defaults } = useVersionDefaults();
  // A refused Profile is the Profile field's error.
  const fieldError =
    add.error instanceof ApiError
      ? add.error.fields.find((f) => f.field === "profile_key")
      : undefined;
  const slots = useSlotNames();
  const free = resolutionKeys.filter((k) => !title.versions[k]);
  const [slot, setSlot] = useState<Resolution>(free[0]);
  const [picked, setPicked] = useState<string | null>(null);
  const options = profilesFor(profiles, title.kind, slot);
  // The Version default, else the first Profile that fits.
  const profile =
    (
      options.find((p) => p.key === (picked ?? defaults?.[title.kind][slot])) ??
      options[0]
    )?.key ?? "";
  const pick = (k: Resolution) => {
    setSlot(k);
    setPicked(null);
  };
  return (
    <Modal
      open
      size="small"
      title="Add Version"
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="small"
            disabled={add.isPending || !profile}
            onClick={() =>
              add.mutate(
                { resolution: slot, profile_key: profile },
                { onSuccess: onClose },
              )
            }
          >
            Add
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Select
          size="small"
          aria-label="Version"
          value={slot}
          onChange={(e) => pick(e.target.value as Resolution)}
        >
          {free.map((k) => (
            <option key={k} value={k}>
              {slots.name(k)}
            </option>
          ))}
        </Select>
        <Select
          size="small"
          aria-label="Profile"
          value={profile}
          error={fieldError ? fieldError.message : undefined}
          onChange={(e) => setPicked(e.target.value)}
        >
          {options.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </Select>
        {add.error && !fieldError && (
          <Note variant="error" size="small">
            {add.error.message}
          </Note>
        )}
      </div>
    </Modal>
  );
}
