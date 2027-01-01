// The Library's Music filter: the albums. They are added from the command menu, as Titles are.
import { Plus } from "lucide-react";
import { useAlbums } from "../api/music";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { Note } from "../components/Note";
import { AlbumGrid } from "./AlbumGrid";

export function Music({
  search,
  onAdd,
  onOpenAlbum,
}: {
  search: string;
  /** Opens the command menu, which finds albums. */
  onAdd: () => void;
  onOpenAlbum: (id: number) => void;
}) {
  const albums = useAlbums();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (albums.data ?? []).filter((a) => {
    const name = `${a.artist} ${a.title}`.toLowerCase();
    return words.every((w) => name.includes(w));
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-4 pb-4 dock-clear max-sm:pt-3">
      {albums.isError ? (
        <Note variant="error" size="small">
          Could not load the albums.
        </Note>
      ) : shown.length ? (
        <AlbumGrid albums={shown} onOpen={onOpenAlbum} />
      ) : albums.isSuccess ? (
        <EmptyState
          title={words.length ? "No album matches." : "No album yet"}
          description={
            words.length ? undefined : "Search for one by artist and name."
          }
        >
          {!words.length && (
            <Button
              variant="primary"
              size="small"
              prefix={<Plus />}
              onClick={onAdd}
            >
              Add Album
            </Button>
          )}
        </EmptyState>
      ) : null}
    </div>
  );
}
