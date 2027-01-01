// What a Grab is for, where it is drawn or opened: a Title, or an Album while Music is on.
// chrome: domain-visual
import { coverUrl, useMusicOn } from "../api/music";
import type { QueueItem } from "../api/queue";
import { useOpenPlace } from "../place";
import { AlbumCover } from "../music/AlbumCover";
import { TitlePoster } from "../poster";

type Subject = Pick<QueueItem, "title_id" | "album">;

/** Opens the page of what a Grab is for; undefined when there is none. */
export function useOpenGrab(onOpenTitle: (id: number) => void) {
  const openPlace = useOpenPlace();
  const music = useMusicOn();
  return ({ title_id, album }: Subject): (() => void) | undefined => {
    if (title_id !== null) return () => onOpenTitle(title_id);
    if (album && music) return () => openPlace(`/library/music/${album.id}`);
  };
}

/** The poster of a Grab's Title or the cover of its Album, in a Grab row's size. */
export function GrabPoster({
  grab: g,
}: {
  grab: Subject & Pick<QueueItem, "has_poster">;
}) {
  const music = useMusicOn();
  if (g.title_id !== null)
    return <TitlePoster id={g.title_id} hasPoster={g.has_poster} size="xs" />;
  if (g.album && music)
    return <AlbumCover size="xs" src={coverUrl(g.album.id)} />;
  return <span className="w-7" />;
}
