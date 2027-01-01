// The Library's albums as covers, each opening its page.
import { coverUrl, type Album } from "../api/music";
import { PosterTile, PosterTiles } from "../components/PosterTiles";
import { Poster } from "../poster";

export function AlbumGrid({
  albums,
  onOpen,
}: {
  albums: Album[];
  onOpen: (id: number) => void;
}) {
  return (
    <PosterTiles label="Albums">
      {albums.map((a) => (
        <PosterTile
          key={a.id}
          poster={<Poster size="square" src={coverUrl(a.id)} />}
          title={a.title}
          line={[a.artist, a.year].filter(Boolean).join(" · ")}
          onClick={() => onOpen(a.id)}
        />
      ))}
    </PosterTiles>
  );
}
