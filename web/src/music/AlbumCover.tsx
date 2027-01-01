// chrome: domain-visual
// An album's cover, or a disc where there is none: the Cover Art Archive lacks many.
import { Disc3 } from "lucide-react";
import { Poster, type PosterSize } from "../poster";

export function AlbumCover({
  src,
  alt,
  size,
}: {
  src: string;
  alt?: string;
  size: PosterSize;
}) {
  return (
    <Poster
      // A cover is square: it fills a square frame, and is not cropped in another.
      whole={size !== "square"}
      size={size}
      src={src}
      alt={alt}
      icon={<Disc3 aria-hidden className="size-1/3 max-h-10 min-h-4 min-w-4" />}
    />
  );
}
