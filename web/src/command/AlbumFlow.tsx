import { Plus } from "lucide-react";
import { useEffect, type RefObject } from "react";
import { foundCoverUrl, type FoundAlbum } from "../api/music";
import { CommandMenuGroup, CommandMenuList } from "../components/CommandMenu";
import { Separator } from "../components/ui/separator";
import { AlbumCover } from "../music/AlbumCover";
import { usePhone } from "../responsive";
import { matches, Page, PhoneAction } from "./Page";
import { Hints, Row } from "./Rows";

/** "The Examples · Album": what tells two albums of one name apart, with the year beside the title. */
export const albumLine = (a: FoundAlbum) =>
  [a.artist, a.type].filter(Boolean).join(" · ");

/** An album MusicBrainz found as a page inside the menu, like a Title's. It has nothing to choose, only to add. */
export function AlbumFlow({
  album,
  query,
  inputRef,
  addRef,
  pending,
  onAdd,
  onPop,
}: {
  album: FoundAlbum;
  query: string;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Receives the function that adds (⌘↵ on the page). */
  addRef: RefObject<(() => void) | null>;
  pending: boolean;
  onAdd: () => void;
  onPop: () => void;
}) {
  const phone = usePhone();
  useEffect(() => {
    addRef.current = onAdd;
    return () => {
      addRef.current = null;
    };
  });
  // MusicBrainz takes one request a second, and adding needs a few.
  const note = pending
    ? "Getting the track list from MusicBrainz…"
    : "With its track list from MusicBrainz";
  return (
    <Page crumbs={[album.title]} inputRef={inputRef} onPop={onPop}>
      <div className="shrink-0">
        <div className="flex gap-3.5 px-4 py-3.5">
          <span className="w-16 shrink-0">
            <AlbumCover
              size="square"
              src={foundCoverUrl(album.mbid)}
              alt={`${album.title} cover`}
            />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="text-base font-semibold tracking-tight">
              {album.title}{" "}
              {album.year && (
                <span className="font-normal text-muted-foreground">
                  {album.year}
                </span>
              )}
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {albumLine(album)}
            </p>
          </div>
        </div>
        <Separator />
      </div>
      <CommandMenuList>
        {!phone && matches(query, "Add Album", note) && (
          <CommandMenuGroup>
            <Row
              icon={<Plus />}
              title="Add Album"
              sub={note}
              keys={[{ meta: true, key: "↵" }]}
              disabled={pending}
              run={onAdd}
            />
          </CommandMenuGroup>
        )}
      </CommandMenuList>
      {phone && (
        <PhoneAction
          label="Add Album"
          summary={note}
          loading={pending}
          onClick={onAdd}
        />
      )}
      <Hints
        hints={[
          { label: "Add", keys: [{ meta: true, key: "↵" }] },
          { label: "Back", keys: [{ key: "Esc" }] },
        ]}
      />
    </Page>
  );
}
