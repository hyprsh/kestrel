// The Library's albums as covers, each opening its page.
import { coverUrl, type Album } from "../api/music";
import { PosterTile, PosterTiles } from "../components/PosterTiles";
import { AlbumCover } from "./AlbumCover";
import { downloadText, useAlbumGrabs } from "./download";

export function AlbumGrid({
  albums,
  onOpen,
}: {
  albums: Album[];
  onOpen: (id: number) => void;
}) {
  const grabs = useAlbumGrabs().of;
  const line = (a: Album) => {
    const grab = grabs.get(a.id);
    if (grab?.waiting) return "Needs you";
    if (grab?.active) return downloadText(grab.active);
    return [a.artist, a.year].filter(Boolean).join(" · ");
  };
  return (
    <PosterTiles label="Albums">
      {albums.map((a) => (
        <PosterTile
          key={a.id}
          poster={<AlbumCover size="square" src={coverUrl(a.id)} />}
          title={a.title}
          line={line(a)}
          tone={
            grabs.get(a.id)?.waiting
              ? "text-amber-700 dark:text-amber-400"
              : grabs.get(a.id)?.active && "text-blue-700 dark:text-blue-400"
          }
          onClick={() => onOpen(a.id)}
        />
      ))}
    </PosterTiles>
  );
}
