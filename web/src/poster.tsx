// chrome: domain-visual
// The one poster frame the SPA draws: a lazy image, or the same-size placeholder when there is none.
import { useState, type ReactNode } from "react";
import { apiUrl } from "./api/v2";
import { cx } from "./ui";
import { Skeleton } from "./components/Skeleton";

/**
 * The poster sizes, smallest first: a command menu row (a 24 by 36 crop), a thumbnail, a list row, a Grab row, the add panel,
 * a command menu Title page (48 by 72, 64 by 96 on a phone), a Title page's pane, a Title page with room; `fill` takes the width it is given, as a poster does where it fills a cell, and `square` does so for an album's cover.
 */
const sizes = {
  row: "h-9 w-6 rounded-sm",
  xs: "h-10 w-7 rounded-sm",
  sm: "h-12 w-8 rounded-sm",
  md: "h-15 w-10 rounded-sm",
  lg: "h-[120px] w-20 rounded-sm",
  xl: "h-36 w-24 rounded-md",
  brief: "h-[72px] w-12 rounded-sm",
  sheet: "h-24 w-16 rounded-sm",
  "2xl": "h-42 w-28 rounded-md",
  fill: "aspect-[2/3] w-full rounded-md",
  square: "aspect-square w-full rounded-md",
};

export type PosterSize = keyof typeof sizes;

/** The same sizes in pixels, for a Skeleton that stands where a poster will be. */
const pixels: Record<
  Exclude<PosterSize, "fill" | "square">,
  [number, number]
> = {
  row: [24, 36],
  brief: [48, 72],
  sheet: [64, 96],
  xs: [28, 40],
  sm: [32, 48],
  md: [40, 60],
  lg: [80, 120],
  xl: [96, 144],
  "2xl": [112, 168],
};

/** A Skeleton in a poster's box, for a row whose data is still loading. */
export function PosterSkeleton({ size }: { size: PosterSize }) {
  if (size === "fill" || size === "square")
    return (
      <span className={cx("block shrink-0 overflow-hidden", sizes[size])}>
        <Skeleton width="100%" height="100%" squared />
      </span>
    );
  const [width, height] = pixels[size];
  return (
    <Skeleton width={width} height={height} squared className="shrink-0" />
  );
}

/**
 * A poster, or a placeholder of the same size when `src` is null or cannot be loaded, empty or with `icon`. With
 * no `alt` it is decorative (a thumbnail beside the Title's name).
 */
export function Poster({
  src,
  alt = "",
  size,
  whole = false,
  icon,
}: {
  src: string | null;
  alt?: string;
  size: PosterSize;
  /** Shows all of a picture that is not poster-shaped, as a channel's square one, instead of filling the frame. */
  whole?: boolean;
  icon?: ReactNode;
}) {
  // A Skeleton fills the frame until the image has loaded (or failed), then the image fades in; reduced motion skips the fade.
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const picture = src === failed ? null : src;
  return (
    <span
      data-poster
      data-loading={(picture && !loaded) || undefined}
      aria-hidden={alt ? undefined : true}
      className={cx(
        "relative block shrink-0 overflow-hidden bg-gradient-to-br from-muted to-border",
        sizes[size],
      )}
    >
      {!picture && icon && (
        <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
          {icon}
        </span>
      )}
      {picture && !loaded && (
        <span className="absolute inset-0">
          <Skeleton width="100%" height="100%" squared />
        </span>
      )}
      {picture && (
        <img
          src={picture}
          alt={alt}
          loading="lazy"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(picture)}
          className={cx(
            "size-full motion-safe:transition-opacity motion-safe:duration-200",
            whole ? "object-contain" : "object-cover",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </span>
  );
}

/** A Library Title's poster, served by `GET /titles/{id}/poster` when the Title has one (`has_poster`). */
export function TitlePoster({
  id,
  hasPoster,
  alt,
  size,
}: {
  id: number;
  hasPoster: boolean;
  alt?: string;
  size: PosterSize;
}) {
  return (
    <Poster
      src={hasPoster ? `${apiUrl}/titles/${id}/poster` : null}
      alt={alt}
      size={size}
    />
  );
}
