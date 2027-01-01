// chrome: domain-visual
// A channel's page, laid out as a Series' Title page: the poster, name and facts, then one season's videos, picked with a
// button per season, with what it follows, deleting a video or the whole channel. What is on its way here stands above the seasons.
import { Pencil, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  channelPosterUrl,
  isCustomShow,
  useSetRating,
  type Rating,
  thumbnailUrl,
  useChannel,
  useDownloads,
  useFollows,
  useRemoveChannel,
  useRenameChannel,
  useRemoveVideo,
  type ChannelDetail,
} from "../api/youtube";
import { Button } from "../components/Button";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { DotsMenu, MenuItem } from "../components/Menu";
import { Input } from "../components/Input";
import { Modal, ModalAction } from "../components/Modal";
import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { WideThumbnail } from "../components/PosterTiles";
import { Skeleton } from "../components/Skeleton";
import { plural } from "../format";
import { TitleCorner } from "../layout/TitleHeader";
import { size } from "../library/bits";
import { SeasonPicker } from "../library/SeasonPicker";
import { BackToLibrary } from "../library/TitleDetail";
import { Poster } from "../poster";
import { usePhone } from "../responsive";
import {
  downloadName,
  downloadState,
  isActive,
  useStopDownload,
} from "./downloads";
import { FollowButton, Following } from "./Following";

export function ChannelPage({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const channel = useChannel(id);
  const phone = usePhone();
  const page = useRef<HTMLElement>(null);
  useEffect(() => page.current?.focus(), [id]);
  return (
    <section
      ref={page}
      tabIndex={-1}
      aria-label={channel.data?.channel.title ?? "Channel"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      className="min-w-0 flex-1 overflow-auto dock-clear p-4 outline-none max-sm:pt-[calc(env(safe-area-inset-top)+4.25rem)] sm:px-8 sm:py-6"
    >
      {!phone && <BackToLibrary onClick={onClose} />}
      {channel.data ? (
        <Body detail={channel.data} onClose={onClose} />
      ) : channel.isError ? (
        <Note variant="error" size="small">
          {channel.error.message}
        </Note>
      ) : (
        <>
          <p role="status" className="sr-only">
            Loading
          </p>
          <Skeleton width="100%" height={240} />
        </>
      )}
    </section>
  );
}

/** The downloads that wait or run for this channel, as a Title's page has its Grabs. */
function ChannelDownloads({ id }: { id: number }) {
  const stop = useStopDownload();
  const mine = (useDownloads().data ?? []).filter(
    (d) => d.channel_id === id && isActive(d),
  );
  if (!mine.length) return null;
  return (
    <ul aria-label="Downloads" className="mt-6 flex flex-col gap-2">
      {mine.map((d) => (
        <li key={d.id} className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{downloadName(d)}</span>
            <span className="block text-xs text-muted-foreground">
              {downloadState(d)}
            </span>
          </span>
          <Button
            variant="tertiary"
            size="small"
            svgOnly
            aria-label={`Stop ${downloadName(d)}`}
            disabled={stop.pending}
            onClick={() => void stop.run(d)}
          >
            <X />
          </Button>
        </li>
      ))}
    </ul>
  );
}

const ratings: Rating[] = ["TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"];

function Body({
  detail: { channel, seasons },
  onClose,
}: {
  detail: ChannelDetail;
  onClose: () => void;
}) {
  const phone = usePhone();
  const removeVideo = useRemoveVideo();
  const removeChannel = useRemoveChannel();
  const setRating = useSetRating();
  const rename = useRenameChannel();
  // The name being typed, null while the dialog is closed.
  const [newName, setNewName] = useState<string | null>(null);
  const closeRename = () => {
    rename.reset();
    setNewName(null);
  };
  const follows = useFollows().data;
  const followed = follows?.filter((f) => f.channel_id === channel.id) ?? [];
  const kind = isCustomShow(channel) ? "Show" : "Channel";
  const [video, setVideo] = useState<{ id: number; title: string } | null>(
    null,
  );
  const [all, setAll] = useState(false);
  const [number, setNumber] = useState<number | null>(null);
  // The season picked, or the newest one.
  const season = seasons.find((s) => s.number === number) ?? seasons.at(-1);

  const name = (
    <h1
      className={`font-semibold tracking-tight min-w-0 ${phone ? "text-2xl text-balance" : "text-3xl"}`}
    >
      {channel.title}
    </h1>
  );
  const facts = (
    <div className="text-sm text-muted-foreground">
      {[
        seasons.length > 0 && plural(seasons.length, "season"),
        plural(channel.videos, "video"),
        channel.size > 0 && size(channel.size),
      ]
        .filter(Boolean)
        .join(" · ")}
    </div>
  );
  const about = channel.description && (
    <p className="text-sm line-clamp-2 max-w-prose text-muted-foreground">
      {channel.description}
    </p>
  );
  const rating = (
    <Select
      className="w-56 max-w-full"
      size="small"
      label="Age rating"
      value={channel.chosen_rating ?? "auto"}
      hint={
        channel.rating_by_hand &&
        `Its NFO says ${channel.rating}, written by hand.`
      }
      disabled={setRating.isPending}
      error={setRating.error?.message}
      options={[
        {
          value: "auto",
          label:
            channel.chosen_rating !== null
              ? "Automatic"
              : `Automatic (${channel.rating || "none"})`,
        },
        { value: "", label: "No rating" },
        ...ratings.map((r) => ({ value: r, label: r })),
      ]}
      onChange={(e) =>
        setRating.mutate({
          id: channel.id,
          rating:
            e.target.value === "auto" ? null : (e.target.value as Rating | ""),
        })
      }
    />
  );
  const link = !isCustomShow(channel) && (
    <a
      className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      href={`https://www.youtube.com/channel/${channel.youtube_id}`}
      target="_blank"
      rel="noreferrer"
    >
      YouTube
    </a>
  );
  const menu = (
    <DotsMenu size="medium" aria-label={`${kind} actions`}>
      <MenuItem
        prefix={<Pencil aria-hidden className="size-4" />}
        onSelect={() => setNewName(channel.title)}
      >
        Rename {kind}
      </MenuItem>
      <MenuItem
        type="error"
        prefix={<Trash2 aria-hidden className="size-4" />}
        onSelect={() => setAll(true)}
      >
        Delete {kind}
      </MenuItem>
    </DotsMenu>
  );
  const poster = (
    <Poster
      whole
      size="fill"
      src={channelPosterUrl(channel)}
      alt={`${channel.title} poster`}
    />
  );
  const videos = !season ? (
    <p className="mt-6 text-sm text-muted-foreground">
      {followed.length
        ? "No video yet. New ones come by themselves."
        : "No video yet."}
    </p>
  ) : (
    <div className="mt-6 flex min-w-0 flex-col gap-3">
      {seasons.length > 1 && (
        <SeasonPicker
          seasons={seasons.map((s) => s.number)}
          picked={season.number}
          onPick={setNumber}
        />
      )}
      <div className="rounded-lg ring-1 ring-foreground/10">
        <div className="flex min-h-14 items-center gap-3 rounded-t-lg bg-foreground/5 px-3.5 py-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h2 className="truncate text-sm font-medium">{season.title}</h2>
            <span className="text-xs text-muted-foreground">
              {plural(season.videos.length, "video")}
            </span>
          </div>
          {season.playlist_id &&
            follows &&
            !follows.some((f) => f.youtube_id === season.playlist_id) && (
              <FollowButton
                key={season.playlist_id}
                kind="playlist"
                name={season.title}
                url={`https://www.youtube.com/playlist?list=${season.playlist_id}`}
                show={channel.title}
              />
            )}
        </div>
        <ul aria-label={season.title}>
          {season.videos.map((v) => (
            <li
              key={v.id}
              className="flex min-w-0 items-center gap-3 border-t border-border px-3.5 py-2"
            >
              <WideThumbnail src={thumbnailUrl(v.id)} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 text-sm">{v.title}</span>
                <span className="block text-xs text-muted-foreground">
                  Episode {v.number} · {size(v.size)}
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
      </div>
    </div>
  );

  return (
    <>
      {phone ? (
        <div>
          <div className="flex items-center gap-4">
            <span className="w-24 shrink-0">{poster}</span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              {name}
              {facts}
              {link}
              {rating}
            </div>
          </div>
          {/* The menu sits in the header, across from Back. */}
          <TitleCorner>{menu}</TitleCorner>
          <div className="mt-4">{about}</div>
          <Following channel={channel} />
          <ChannelDownloads id={channel.id} />
          {videos}
        </div>
      ) : (
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[13rem_minmax(0,1fr)] items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
          {poster}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-start justify-between gap-3">
              {name}
              {menu}
            </div>
            {facts}
            {about}
            {link}
            {rating}
            <Following channel={channel} />
            <ChannelDownloads id={channel.id} />
            {videos}
          </div>
        </div>
      )}
      {newName !== null && (
        <Modal
          open
          onClose={() => !rename.isPending && closeRename()}
          title={`Rename ${channel.title}`}
          description="Its folder and files are renamed too. A media server takes it for a new show."
          actions={
            <>
              <ModalAction
                variant="secondary"
                disabled={rename.isPending}
                onClick={closeRename}
              >
                Cancel
              </ModalAction>
              <ModalAction
                loading={rename.isPending}
                disabled={!newName.trim()}
                onClick={() =>
                  rename.mutate(
                    { id: channel.id, title: newName },
                    { onSuccess: closeRename },
                  )
                }
              >
                Rename
              </ModalAction>
            </>
          }
        >
          <Input
            label="Name"
            value={newName}
            maxLength={100}
            error={rename.error?.message}
            onChange={(e) => {
              rename.reset();
              setNewName(e.target.value);
            }}
          />
        </Modal>
      )}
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
        title={`Delete ${channel.title}?`}
        description={[
          `The folder ${channel.folder} is removed with everything in it.`,
          // Said without the names while the list is not there.
          !follows
            ? "Kestrel also stops following what brings new videos into it."
            : followed.length > 0 &&
              `Kestrel stops following ${followed.map((f) => f.title).join(", ")}.`,
        ]
          .filter(Boolean)
          .join(" ")}
        irreversibleDescription="This cannot be undone."
        confirmLabel={`Delete ${kind}`}
        loading={removeChannel.isPending}
        error={removeChannel.error}
        onCancel={() => {
          removeChannel.reset();
          setAll(false);
        }}
        onConfirm={() =>
          removeChannel.mutate(channel.id, { onSuccess: onClose })
        }
      />
    </>
  );
}
