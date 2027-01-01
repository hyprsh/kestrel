// The Library's YouTube filter: the download queue, the channels and the matcher.
import { Plus, X } from "lucide-react";
import { useChannels, useDownloads, useRemoveDownload } from "../api/youtube";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { Note } from "../components/Note";
import { clockTime } from "../time";
import { ChannelGrid } from "./ChannelGrid";
import { MatchFolders } from "./MatchFolders";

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
  onAdd,
  onOpenChannel,
}: {
  search: string;
  /** Opens the command menu, which takes a link. */
  onAdd: () => void;
  onOpenChannel: (id: number) => void;
}) {
  const channels = useChannels();
  const text = search.trim().toLowerCase();
  const shown = (channels.data ?? []).filter((c) =>
    c.title.toLowerCase().includes(text),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4 dock-clear">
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
          description={
            text ? undefined : "Add a video, playlist or channel by its link."
          }
        >
          {!text && (
            <Button
              variant="primary"
              size="small"
              prefix={<Plus />}
              onClick={onAdd}
            >
              Add from YouTube
            </Button>
          )}
        </EmptyState>
      ) : null}
    </div>
  );
}
