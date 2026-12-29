// The YouTube matcher: folders Kestrel does not know, each tied to a channel by a suggestion or a pasted link.
import { useState } from "react";
import {
  useChannelSearch,
  useFolders,
  useLinkShow,
  useMatchFolder,
  type Folder,
} from "../api/youtube";
import { Button } from "../components/Button";
import { Input } from "../components/Input";
import { Modal, ModalAction } from "../components/Modal";
import { Note } from "../components/Note";
import { useDebounced } from "../loading";
import { ShowField } from "./ShowField";

function MatchDialog({
  folder,
  onClose,
}: {
  folder: Folder;
  onClose: () => void;
}) {
  const match = useMatchFolder();
  const search = useChannelSearch(folder.name);
  const [url, setUrl] = useState("");
  const [show, setShow] = useState<string | null>(null);
  const typed = useDebounced(url.trim(), 500);
  const suggested = useLinkShow(
    /youtube\.com\/\S{2,}/.test(typed) ? typed : "",
  ).data;
  const pick = (link: string) => {
    setUrl(link);
    setShow(null);
  };
  return (
    <Modal
      open
      onClose={() => !match.isPending && onClose()}
      title={`Match ${folder.name}`}
      description="Its videos are renamed and moved into the channel's folders. No file is deleted."
      actions={
        <>
          <ModalAction
            variant="secondary"
            disabled={match.isPending}
            onClick={onClose}
          >
            Cancel
          </ModalAction>
          <ModalAction
            loading={match.isPending}
            disabled={!url.trim() || show?.trim() === ""}
            onClick={() =>
              match.mutate(
                { path: folder.path, url, ...(show && { show }) },
                { onSuccess: onClose },
              )
            }
          >
            Match
          </ModalAction>
        </>
      }
    >
      <Input
        label="Channel link"
        placeholder="https://www.youtube.com/@channel"
        value={url}
        onChange={(e) => pick(e.target.value)}
      />
      {search.isPending && (
        <p className="text-muted-foreground">Searching YouTube…</p>
      )}
      {search.isError && (
        <Note variant="error" size="small">
          {search.error.message}
        </Note>
      )}
      <ul aria-label="Suggested channels" className="flex flex-col gap-1">
        {search.data?.slice(0, 5).map((c) => (
          <li key={c.url}>
            <Button
              variant={url === c.url ? "secondary" : "tertiary"}
              size="small"
              aria-pressed={url === c.url}
              onClick={() => pick(c.url)}
            >
              {c.name}
            </Button>
          </li>
        ))}
      </ul>
      {suggested !== undefined && (
        <ShowField
          key={url}
          suggested={suggested}
          value={show}
          onChange={setShow}
        />
      )}
      {match.isError && (
        <Note variant="error" size="small">
          {match.error.message}
        </Note>
      )}
    </Modal>
  );
}

export function MatchFolders() {
  const folders = useFolders();
  const [open, setOpen] = useState<Folder | null>(null);
  if (!folders.data?.length) return null;
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">
        Match folders to channels ({folders.data.length})
      </summary>
      <ul aria-label="Unmatched folders" className="mt-2 flex flex-col gap-2">
        {folders.data.map((f) => (
          <li key={f.path} className="flex min-w-0 items-center gap-3">
            <span className="min-w-0 flex-1 truncate" title={f.path}>
              {f.name}
              <span className="ml-2 text-xs text-muted-foreground">
                {f.videos} {f.videos === 1 ? "video" : "videos"}
              </span>
            </span>
            <Button
              variant="secondary"
              size="small"
              aria-label={`Match ${f.name}`}
              onClick={() => setOpen(f)}
            >
              Match
            </Button>
          </li>
        ))}
      </ul>
      {open && <MatchDialog folder={open} onClose={() => setOpen(null)} />}
    </details>
  );
}
