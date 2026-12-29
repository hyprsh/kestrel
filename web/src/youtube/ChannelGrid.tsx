// The channels of the Library as posters, each opening its page.
import { channelPosterUrl, type Channel } from "../api/youtube";
import { PosterTile, PosterTiles } from "../components/PosterTiles";
import { size } from "../library/bits";
import { Poster } from "../poster";

export function ChannelGrid({
  channels,
  onOpen,
}: {
  channels: Channel[];
  onOpen: (id: number) => void;
}) {
  return (
    <PosterTiles label="YouTube channels">
      {channels.map((c) => (
        <PosterTile
          key={c.id}
          poster={<Poster whole size="fill" src={channelPosterUrl(c)} />}
          title={c.title}
          line={[
            `${c.videos} ${c.videos === 1 ? "video" : "videos"}`,
            c.size > 0 && size(c.size),
          ]
            .filter(Boolean)
            .join(" · ")}
          onClick={() => onOpen(c.id)}
        />
      ))}
    </PosterTiles>
  );
}
