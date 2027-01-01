// chrome: domain-visual
// An album's page, laid out as a channel's: the cover, name and facts, then the tracks of each disc.
import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/queries";
import {
  coverUrl,
  useAlbum,
  useAlbums,
  useMonitorAlbum,
  useRemoveAlbum,
  type AlbumDetail,
} from "../api/music";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { DotsMenu, MenuItem } from "../components/Menu";
import { Note } from "../components/Note";
import { Skeleton } from "../components/Skeleton";
import { Checkbox } from "../components/Checkbox";
import { useToasts } from "../components/Toast";
import { plural } from "../format";
import { size } from "../library/bits";
import { TitleCorner } from "../layout/TitleHeader";
import { MonitorToggle } from "../library/MonitorButton";
import { BackToLibrary } from "../library/TitleDetail";
import { AlbumDownload } from "./AlbumDownload";
import { AlbumCover } from "./AlbumCover";
import { usePhone } from "../responsive";

export function AlbumPage({
  id,
  onClose,
}: {
  id: number;
  onClose: () => void;
}) {
  const album = useAlbum(id);
  const albums = useAlbums();
  // Removed, here or in another tab: what is cached of it is no longer true.
  const gone =
    (album.error instanceof ApiError && album.error.status === 404) ||
    (albums.isSuccess &&
      !albums.isFetching &&
      !albums.data.some((a) => a.id === id));
  const phone = usePhone();
  const page = useRef<HTMLElement>(null);
  useEffect(() => page.current?.focus(), [id]);
  return (
    <section
      ref={page}
      tabIndex={-1}
      aria-label={album.data?.album.title ?? "Album"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
      className="min-w-0 flex-1 overflow-auto dock-clear p-4 outline-none max-sm:pt-[calc(env(safe-area-inset-top)+4.25rem)] sm:px-8 sm:py-6"
    >
      {!phone && <BackToLibrary onClick={onClose} />}
      {album.data && !gone ? (
        <Body
          detail={album.data}
          onClose={onClose}
          focusPage={() => page.current?.focus()}
        />
      ) : gone ? (
        <Note size="small">This album is not in the Library.</Note>
      ) : album.isError ? (
        <Note variant="error" size="small">
          {album.error.message}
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

const minutes = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** "FLAC 16-bit", "MP3 320 kbit/s". */
const quality = (f: NonNullable<AlbumDetail["files"]>) =>
  [
    f.codec.toUpperCase(),
    f.bit_depth
      ? `${f.bit_depth}-bit`
      : f.bitrate > 0 && `${Math.round(f.bitrate / 1000)} kbit/s`,
  ]
    .filter(Boolean)
    .join(" ");

function Body({
  detail: { album, tracks, files, failed, monitored, search },
  onClose,
  focusPage,
}: {
  detail: AlbumDetail;
  onClose: () => void;
  focusPage: () => void;
}) {
  const phone = usePhone();
  const remove = useRemoveAlbum();
  const monitor = useMonitorAlbum(album.id);
  const [removing, setRemoving] = useState(false);
  const toasts = useToasts();
  const [deleteFiles, setDeleteFiles] = useState(false);
  const discs = [...new Set(tracks.map((t) => t.disc))];

  const name = (
    <div className="min-w-0">
      <h1
        className={`font-semibold tracking-tight ${phone ? "text-2xl text-balance" : "text-3xl"}`}
      >
        {album.title}
      </h1>
      <p className="text-base text-muted-foreground">{album.artist}</p>
    </div>
  );
  const facts = (
    <div className="text-sm text-muted-foreground">
      {[
        album.type,
        album.year,
        plural(album.tracks, "track"),
        files && quality(files),
        files && size(files.size),
      ]
        .filter(Boolean)
        .join(" · ")}
      {files && (
        <span className="block text-xs wrap-anywhere">{files.folder}</span>
      )}
    </div>
  );
  const link = (
    <a
      className="self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      href={`https://musicbrainz.org/release-group/${album.mbid}`}
      target="_blank"
      rel="noreferrer"
    >
      MusicBrainz
    </a>
  );
  // One that is there is not searched for, so there is nothing to switch.
  const toggle = search && (
    <span className="mt-1 self-start">
      <MonitorToggle
        size="small"
        monitored={monitored}
        pending={monitor.isPending}
        onChange={(on) => monitor.mutateAsync(on)}
      />
    </span>
  );
  const menu = (
    <DotsMenu size="medium" aria-label="Album actions">
      <MenuItem
        type="error"
        prefix={<Trash2 aria-hidden className="size-4" />}
        onSelect={() => setRemoving(true)}
      >
        Remove Album
      </MenuItem>
    </DotsMenu>
  );
  const cover = (
    <AlbumCover
      size="square"
      src={coverUrl(album.id)}
      alt={`${album.title} cover`}
    />
  );
  const download = (
    <AlbumDownload
      id={album.id}
      files={files}
      failed={failed}
      search={monitored ? search : null}
      focusPage={focusPage}
    />
  );
  const list = (
    <div className="mt-6 flex min-w-0 flex-col gap-4">
      {discs.map((disc) => {
        const label = discs.length > 1 ? `Disc ${disc}` : "Tracks";
        return (
          <div key={disc} className="rounded-lg ring-1 ring-foreground/10">
            <div className="rounded-t-lg bg-foreground/5 px-3.5 py-2.5">
              <h2 className="text-sm font-medium">{label}</h2>
            </div>
            <ol aria-label={label}>
              {tracks
                .filter((t) => t.disc === disc)
                .map((t) => (
                  <li
                    key={t.number}
                    className="flex min-w-0 items-center gap-3 border-t border-border px-3.5 py-2 text-sm"
                  >
                    <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">
                      {t.number}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2">{t.title}</span>
                      {t.artist !== album.artist && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {t.artist}
                        </span>
                      )}
                    </span>
                    {t.length_ms !== null && (
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {minutes(t.length_ms)}
                      </span>
                    )}
                  </li>
                ))}
            </ol>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {phone ? (
        <div>
          <div className="flex items-center gap-4">
            <span className="w-28 shrink-0">{cover}</span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              {name}
              {facts}
              {link}
              {toggle}
            </div>
          </div>
          {/* The menu sits in the header, across from Back. */}
          <TitleCorner>{menu}</TitleCorner>
          {download}
          {list}
        </div>
      ) : (
        <div className="mx-auto grid w-full max-w-6xl grid-cols-[13rem_minmax(0,1fr)] items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
          {cover}
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-start justify-between gap-3">
              {name}
              {menu}
            </div>
            {facts}
            {link}
            {toggle}
            {download}
            {list}
          </div>
        </div>
      )}
      <DestructiveActionModal
        open={removing}
        title={`Remove ${album.title}?`}
        description={
          files ? (
            <Checkbox
              checked={deleteFiles}
              onChange={setDeleteFiles}
              description="Only files Kestrel filed and nobody changed since."
            >
              Also delete files
            </Checkbox>
          ) : (
            "It leaves the Library. A download of it is stopped."
          )
        }
        confirmLabel="Remove Album"
        loading={remove.isPending}
        error={remove.error}
        onCancel={() => {
          remove.reset();
          setDeleteFiles(false);
          setRemoving(false);
        }}
        onConfirm={() =>
          remove.mutate(
            { id: album.id, deleteFiles },
            {
              onSuccess: ({ left }) => {
                if (left.length)
                  toasts.warning(
                    `Kept ${plural(left.length, "file")} of ${album.title}, changed since Kestrel filed ${left.length === 1 ? "it" : "them"}`,
                  );
                onClose();
              },
            },
          )
        }
      />
    </>
  );
}
