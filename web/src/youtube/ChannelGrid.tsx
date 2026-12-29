// The channels of the Library as posters, each opening its videos.
import { useState } from "react";
import { thumbnailUrl, type Channel } from "../api/youtube";
import { PosterTile, PosterTiles } from "../components/PosterTiles";
import { size } from "../library/bits";
import { Poster } from "../poster";
import { ChannelDialog } from "./ChannelDialog";

export function ChannelGrid({ channels }: { channels: Channel[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <PosterTiles label="YouTube channels">
        {channels.map((c) => (
          <PosterTile
            key={c.id}
            poster={
              <Poster
                size="fill"
                src={
                  c.cover_video_id === null
                    ? null
                    : thumbnailUrl(c.cover_video_id)
                }
              />
            }
            title={c.title}
            line={[
              `${c.videos} ${c.videos === 1 ? "video" : "videos"}`,
              c.size > 0 && size(c.size),
            ]
              .filter(Boolean)
              .join(" · ")}
            onClick={() => setOpen(c.id)}
          />
        ))}
      </PosterTiles>
      {open !== null && (
        <ChannelDialog id={open} onClose={() => setOpen(null)} />
      )}
    </>
  );
}
