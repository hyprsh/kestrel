// What a show follows, on its page: each channel and playlist with how its last check went, and the dialog that
// starts following one.
import { useState } from "react";
import {
  isCustomShow,
  useFollow,
  useFollows,
  useUnfollow,
  type Channel,
  type Follow,
} from "../api/youtube";
import { Button } from "../components/Button";
import { Modal, ModalAction } from "../components/Modal";
import { Note } from "../components/Note";
import { RadioGroup, RadioGroupItem } from "../components/RadioGroup";
import { plural } from "../format";
import { sinceOf } from "../health/tiles";
import { ago, useNow } from "../time";
import { useReport } from "../toasts";

/** What following can bring besides new videos. */
export const existingLabel = {
  channel: "Also the newest 50 now",
  playlist: "Also the whole playlist now",
};

/** What a follow has left to do or left out: "1 new video waiting · 1 failed · 2 skipped: not made for kids". */
const counts = (f: Follow) =>
  [
    f.waiting > 0 && `${plural(f.waiting, "new video")} waiting`,
    f.failed > 0 && `${f.failed} failed`,
    f.skipped > 0 && `${f.skipped} skipped: not made for kids`,
  ]
    .filter(Boolean)
    .join(" · ");

export function Following({ channel }: { channel: Channel }) {
  const follows = useFollows();
  const unfollow = useUnfollow();
  const report = useReport();
  const now = useNow();
  if (follows.isError)
    return (
      <Note variant="error" size="small" className="mt-6">
        Could not load what is followed.
      </Note>
    );
  if (!follows.data) return null;
  const mine = follows.data.filter((f) => f.channel_id === channel.id);
  const offer =
    !isCustomShow(channel) &&
    !follows.data.some((f) => f.youtube_id === channel.youtube_id);
  if (!mine.length && !offer) return null;
  return (
    <section aria-label="Following" className="mt-6 flex flex-col gap-3">
      <h2 className="text-base font-medium">Following</h2>
      {mine.length > 0 && (
        <ul aria-label="Following" className="flex flex-col gap-3">
          {mine.map((f) => (
            <li key={f.id} className="flex min-w-0 items-start gap-3">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm">{f.title}</span>
                <span className="text-xs text-muted-foreground">
                  {f.kind === "channel" ? "Channel" : "Playlist"} · Checked{" "}
                  {ago(f.checked_at, now)}
                </span>
                {f.error && (
                  <span className="text-xs break-words text-amber-700 dark:text-amber-400">
                    {f.error.replace(/[.\s]+$/, "")}. Next check at{" "}
                    {sinceOf(f.next_check_at)}.
                  </span>
                )}
                {counts(f) && (
                  <span className="text-xs text-muted-foreground">
                    {counts(f)}
                  </span>
                )}
              </span>
              <Button
                variant="secondary"
                size="small"
                aria-label={`Unfollow ${f.title}`}
                disabled={unfollow.isPending}
                onClick={() =>
                  void report(unfollow.mutateAsync(f.id), {
                    failed: `Could not unfollow ${f.title}`,
                  })
                }
              >
                Unfollow
              </Button>
            </li>
          ))}
        </ul>
      )}
      {offer && (
        <div className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">
            New videos of the channel do not come by themselves.
          </span>
          <FollowButton
            kind="channel"
            name={channel.title}
            url={`https://www.youtube.com/channel/${channel.youtube_id}`}
          />
        </div>
      )}
    </section>
  );
}

/** Opens the dialog that follows a channel or playlist. */
export function FollowButton({
  kind,
  name,
  url,
  show,
}: {
  kind: Follow["kind"];
  name: string;
  url: string;
  /** The show its videos go into; left out, the channel's own. */
  show?: string;
}) {
  const [open, setOpen] = useState(false);
  const [existing, setExisting] = useState(false);
  const follow = useFollow();
  const close = () => {
    follow.reset();
    setExisting(false);
    setOpen(false);
  };
  return (
    <>
      <Button
        variant="secondary"
        size="small"
        aria-label={`Follow ${name}`}
        onClick={() => setOpen(true)}
      >
        Follow
      </Button>
      <Modal
        open={open}
        onClose={() => !follow.isPending && close()}
        title={`Follow ${name}`}
        description="Kestrel looks for new videos twice a day and downloads them by itself."
        actions={
          <>
            <ModalAction
              variant="secondary"
              disabled={follow.isPending}
              onClick={close}
            >
              Cancel
            </ModalAction>
            <ModalAction
              loading={follow.isPending}
              onClick={() =>
                follow.mutate(
                  { url, existing, ...(show && { show }) },
                  { onSuccess: close },
                )
              }
            >
              Follow
            </ModalAction>
          </>
        }
      >
        <RadioGroup
          aria-label="Videos"
          value={existing ? "existing" : "new"}
          onChange={(v) => setExisting(v === "existing")}
        >
          <RadioGroupItem value="new">Only new videos</RadioGroupItem>
          <RadioGroupItem value="existing">
            {existingLabel[kind]}
          </RadioGroupItem>
        </RadioGroup>
        {follow.isError && (
          <Note variant="error" size="small">
            {follow.error.message}
          </Note>
        )}
      </Modal>
    </>
  );
}
