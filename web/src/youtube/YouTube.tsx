// The Library's YouTube filter: the channels and the matcher.
import { Plus } from "lucide-react";
import { useChannels } from "../api/youtube";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { Note } from "../components/Note";
import { ChannelGrid } from "./ChannelGrid";
import { MatchFolders } from "./MatchFolders";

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
