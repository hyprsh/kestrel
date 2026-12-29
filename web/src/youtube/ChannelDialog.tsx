// A channel's videos by season, with deleting a video or the whole channel.
import { Trash2 } from "lucide-react";
import { useState } from "react";
import {
  thumbnailUrl,
  useChannel,
  useRemoveChannel,
  useRemoveVideo,
} from "../api/youtube";
import { Button } from "../components/Button";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { Modal, ModalAction, ModalActions } from "../components/Modal";
import { Note } from "../components/Note";
import { Skeleton } from "../components/Skeleton";
import { WideThumbnail } from "../components/PosterTiles";
import { size } from "../library/bits";

export function ChannelDialog({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const channel = useChannel(id);
  const removeVideo = useRemoveVideo();
  const removeChannel = useRemoveChannel();
  const [video, setVideo] = useState<{ id: number; title: string } | null>(
    null,
  );
  const [all, setAll] = useState(false);
  const title = channel.data?.channel.title ?? "Channel";
  return (
    <>
      <Modal
        open={video === null && !all}
        onClose={onClose}
        aria-label={title}
        className="max-w-2xl"
      >
        <h2 className="text-base font-medium">{title}</h2>
        {channel.isError && (
          <Note variant="error" size="small">
            {channel.error.message}
          </Note>
        )}
        {channel.isPending && <Skeleton width="100%" height={80} />}
        {channel.data?.seasons.map((s) => (
          <section key={s.number} className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-muted-foreground">
              {s.title}
            </h3>
            <ul aria-label={s.title} className="flex flex-col gap-2">
              {s.videos.map((v) => (
                <li key={v.id} className="flex min-w-0 items-center gap-3">
                  <WideThumbnail src={thumbnailUrl(v.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{v.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {size(v.size)}
                    </span>
                  </span>
                  <Button
                    variant="tertiary"
                    size="small"
                    svgOnly
                    aria-label={`Delete ${v.title}`}
                    onClick={() => setVideo(v)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <ModalActions>
          <ModalAction variant="secondary" onClick={() => setAll(true)}>
            Delete Channel
          </ModalAction>
          <ModalAction onClick={onClose}>Close</ModalAction>
        </ModalActions>
      </Modal>
      <DestructiveActionModal
        open={video !== null}
        title="Delete this video?"
        description={video?.title}
        irreversibleDescription="Its file is removed from disk."
        confirmLabel="Delete Video"
        loading={removeVideo.isPending}
        error={removeVideo.error}
        onCancel={() => {
          removeVideo.reset();
          setVideo(null);
        }}
        onConfirm={() =>
          removeVideo.mutate(video!.id, { onSuccess: () => setVideo(null) })
        }
      />
      <DestructiveActionModal
        open={all}
        title={`Delete ${title}?`}
        description={`The folder ${channel.data?.channel.folder ?? ""} is removed with everything in it.`}
        irreversibleDescription="This cannot be undone."
        confirmLabel="Delete Channel"
        loading={removeChannel.isPending}
        error={removeChannel.error}
        onCancel={() => {
          removeChannel.reset();
          setAll(false);
        }}
        onConfirm={() => removeChannel.mutate(id, { onSuccess: onClose })}
      />
    </>
  );
}
