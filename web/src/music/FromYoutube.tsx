// chrome: domain-visual
// An Album from YouTube, for what usenet lacks: what YouTube has, track by track, and its download once a person confirms.
import { useState } from "react";
import {
  useAlbumOnYoutube,
  useGetFromYoutube,
  type YoutubeAlbum,
} from "../api/music";
import { Button } from "../components/Button";
import { LoadingDots } from "../components/LoadingDots";
import { Modal, ModalAction } from "../components/Modal";
import { Note } from "../components/Note";
import { minutes, plural } from "../format";
import { useReport } from "../toasts";

export function FromYoutube({ id }: { id: number }) {
  const found = useAlbumOnYoutube(id);
  const items = found.data;
  return (
    <section
      aria-label="YouTube"
      aria-busy={found.isFetching}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="small"
          disabled={found.isFetching}
          onClick={() => void found.refetch()}
        >
          {items ? "Look on YouTube Again" : "Get from YouTube…"}
        </Button>
        {found.isFetching && <LoadingDots>Looking on YouTube</LoadingDots>}
      </div>
      {found.isError && !found.isFetching && (
        <Note variant="error" size="small">
          {found.error.message}
        </Note>
      )}
      {items && !found.isError && !items.length && (
        <p role="status" className="text-sm text-muted-foreground">
          YouTube has no album like this one.
        </p>
      )}
      {!found.isError &&
        items?.map((item) =>
          item.fits ? (
            <Fits key={item.id} id={id} item={item} busy={found.isFetching} />
          ) : (
            <Differs key={item.id} item={item} />
          ),
        )}
    </section>
  );
}

const card =
  "flex min-w-0 flex-col gap-3 rounded-lg p-3.5 text-sm ring-1 ring-foreground/10";

function Name({ item, children }: { item: YoutubeAlbum; children: string }) {
  return (
    <div className="min-w-0">
      <h3 className="font-medium wrap-anywhere">{item.title}</h3>
      <p className="wrap-anywhere text-muted-foreground">
        {[item.artist, children].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

const lossy = "The sound is lossy: AAC at about 130 kbit/s, not FLAC.";

function Fits({
  id,
  item,
  busy,
}: {
  id: number;
  item: YoutubeAlbum;
  busy: boolean;
}) {
  const get = useGetFromYoutube(id);
  const report = useReport();
  const [asking, setAsking] = useState(false);
  const close = () => setAsking(false);
  return (
    <div role="group" aria-label={item.title} className={card}>
      <Name item={item}>
        {`${plural(item.tracks.length, "track")}, all as in this album`}
      </Name>
      <ol aria-label="Tracks on YouTube" className="flex flex-col gap-1.5">
        {item.tracks.map((t, i) => (
          <li key={i} className="flex min-w-0 gap-3">
            <span className="min-w-0 flex-1 wrap-anywhere">{t.title}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {minutes(t.length_ms)}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground">{lossy}</p>
      <span>
        <Button
          size="small"
          disabled={busy || get.isPending}
          loading={get.isPending}
          onClick={() => setAsking(true)}
        >
          Download…
        </Button>
      </span>
      <Modal
        open={asking}
        onClose={close}
        title="Download this album from YouTube?"
        description={`${lossy} Once the album is filed, Kestrel does not look for a better copy by itself. To replace it later, delete the album’s files first.`}
        actions={
          <>
            <ModalAction variant="secondary" onClick={close}>
              Cancel
            </ModalAction>
            <ModalAction
              onClick={() => {
                close();
                void report(get.mutateAsync(item.id), {
                  failed: "Could not start the download",
                });
              }}
            >
              Download
            </ModalAction>
          </>
        }
      />
    </div>
  );
}

/** One that is not the whole album: what is wrong with it, and no button. */
function Differs({ item }: { item: YoutubeAlbum }) {
  const wrong = item.tracks.filter((t) => t.problem);
  const lines = [
    ...item.missing.map((t) => `Missing: ${t.title}`),
    ...wrong.map((t) =>
      t.problem === "length"
        ? `Another length: ${t.title}, ${minutes(t.length_ms)}${t.expected_ms === null ? "" : ` instead of ${minutes(t.expected_ms)}`}`
        : `Not on this album: ${t.title}`,
    ),
  ];
  return (
    <div role="group" aria-label={item.title} className={card}>
      <Name item={item}>{plural(item.tracks.length, "track")}</Name>
      <p className="text-amber-700 dark:text-amber-400">
        {lines.length
          ? "This is not the same album, so Kestrel cannot download it."
          : "Kestrel is not sure that this is the same album, so it cannot download it."}
      </p>
      {lines.length > 0 && (
        <ul
          aria-label="What is different"
          className="flex flex-col gap-1.5 text-muted-foreground"
        >
          {lines.slice(0, maxLines).map((line, i) => (
            <li key={i} className="wrap-anywhere">
              {line}
            </li>
          ))}
          {lines.length > maxLines && (
            <li>{`and ${lines.length - maxLines} more`}</li>
          )}
        </ul>
      )}
    </div>
  );
}

const maxLines = 8;
