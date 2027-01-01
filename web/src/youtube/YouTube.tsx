// The Library's YouTube filter: a link to paste, the download queue, the channels and the matcher.
import { X } from "lucide-react";
import { useState } from "react";
import { useRootFolders } from "../api/settings";
import {
  useAddDownload,
  useChannels,
  useDownloads,
  useLinkShow,
  useRemoveDownload,
} from "../api/youtube";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { Input } from "../components/Input";
import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { useDebounced } from "../loading";
import { clockTime } from "../time";
import { ChannelGrid } from "./ChannelGrid";
import { MatchFolders } from "./MatchFolders";
import { ShowField } from "./ShowField";

function AddLink() {
  const add = useAddDownload();
  const roots = useRootFolders().data?.series ?? [];
  const [url, setUrl] = useState("");
  const [root, setRoot] = useState("");
  const [show, setShow] = useState<string | null>(null);
  // Once typing has stopped: each look-up goes out to YouTube.
  const typed = useDebounced(url.trim(), 500);
  const link = /(youtu\.be\/|youtube\.com\/)\S{2,}/.test(typed) ? typed : "";
  const suggested = useLinkShow(link).data;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate(
          { url, ...(root && { root_folder: root }), ...(show && { show }) },
          {
            onSuccess: () => {
              setUrl("");
              setShow(null);
            },
          },
        );
      }}
    >
      <Input
        className="min-w-48 flex-1"
        label="YouTube link"
        placeholder="A video, playlist or channel"
        value={url}
        error={add.error?.message}
        onChange={(e) => {
          add.reset();
          setUrl(e.target.value);
          setShow(null);
        }}
      />
      {suggested !== undefined && (
        <ShowField
          key={link}
          suggested={suggested}
          value={show}
          onChange={setShow}
        />
      )}
      {roots.length > 1 && (
        <Select
          label="Folder"
          value={root || roots[0]}
          options={roots.map((r) => ({ value: r, label: r }))}
          onChange={(e) => setRoot(e.target.value)}
        />
      )}
      <Button
        typeName="submit"
        variant="primary"
        loading={add.isPending}
        disabled={!url.trim() || show?.trim() === ""}
      >
        Download
      </Button>
    </form>
  );
}

function Queue() {
  const downloads = useDownloads();
  const remove = useRemoveDownload();
  if (!downloads.data?.length) return null;
  return (
    <ul aria-label="YouTube downloads" className="flex flex-col gap-2">
      {downloads.data.map((d) => {
        const name = d.title || d.url;
        return (
          <li key={d.id} className="flex min-w-0 items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{name}</span>
              <span
                className={`block text-xs ${d.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}
              >
                {d.status === "queued" &&
                  (d.next_try_at
                    ? `YouTube refuses for now${d.total ? `, ${d.done} of ${d.total} done` : ""}. Next try at ${clockTime(d.next_try_at)}`
                    : "Waiting")}
                {d.status === "running" &&
                  (d.total
                    ? `Downloading, ${d.done} of ${d.total} done`
                    : "Looking it up")}
                {d.status === "done" && `Done, ${d.total} in the Library`}
                {d.status === "failed" && d.error}
              </span>
            </span>
            <Button
              variant="tertiary"
              size="small"
              svgOnly
              aria-label={`${d.status === "running" || d.status === "queued" ? "Stop" : "Clear"} ${name}`}
              onClick={() => remove.mutate(d.id)}
            >
              <X />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function YouTube({
  search,
  onOpenChannel,
}: {
  search: string;
  onOpenChannel: (id: number) => void;
}) {
  const channels = useChannels();
  const text = search.trim().toLowerCase();
  const shown = (channels.data ?? []).filter((c) =>
    c.title.toLowerCase().includes(text),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4 dock-clear">
      <AddLink />
      <Queue />
      <MatchFolders />
      {channels.isError ? (
        <Note variant="error" size="small">
          Could not load the YouTube channels.
        </Note>
      ) : shown.length ? (
        <ChannelGrid channels={shown} onOpen={onOpenChannel} />
      ) : channels.isSuccess ? (
        <EmptyState
          title={text ? "No channel matches." : "No YouTube channel yet"}
          description={text ? undefined : "Paste a link above."}
        />
      ) : null}
    </div>
  );
}
