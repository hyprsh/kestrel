// chrome: domain-visual
// One health check: a status dot, a name and one detail line, tinted red when failing and amber when it warns.
import {
  Item,
  ItemActions,
  ItemContent,
  ItemTitle,
} from "@/components/ui/item";
import { Pill } from "../components/Pill";
import { StatusDot } from "../components/StatusDot";
import { MiddlePath } from "../layout/MiddlePath";
import { useOpenPlace } from "../place";

export type Tone = "ok" | "failing" | "paused" | "low" | "idle" | "update";

const toneUi: Record<
  Tone,
  {
    state: "success" | "error" | "warning" | "neutral" | "info";
    row: string;
    detail: string;
    word: string;
  }
> = {
  ok: {
    state: "success",
    row: "",
    detail: "text-muted-foreground",
    word: "ok",
  },
  failing: {
    state: "error",
    row: "bg-destructive/5",
    detail: "text-destructive",
    word: "failing",
  },
  paused: {
    state: "warning",
    row: "bg-amber-500/10",
    detail: "text-amber-700 dark:text-amber-400",
    word: "paused",
  },
  low: {
    state: "warning",
    row: "bg-amber-500/10",
    detail: "text-amber-700 dark:text-amber-400",
    word: "low",
  },
  idle: {
    state: "neutral",
    row: "",
    detail: "text-muted-foreground",
    word: "off",
  },
  update: {
    state: "info",
    row: "bg-blue-500/10",
    detail: "text-muted-foreground",
    word: "update",
  },
};

export type TileData = {
  key: string;
  /** The plugin instance behind a download client, an indexer or a media server. */
  instanceId?: number | null;
  name: string;
  /** The folders of a disk tile, each cut in the middle when narrow; the tile's name lists them all. */
  paths?: string[];
  tone: Tone;
  /** Replaces the tone's word in the dot's name ("low" for a disk, "not set up"). */
  word?: string;
  /** The one detail line: "Connected", "401: bad API key, since 12:12". */
  detail: string;
  /** Opens a place, such as About for an update. */
  link?: { path: string; label: string };
};

function Dot({ tile }: { tile: TileData }) {
  const ui = toneUi[tile.tone];
  return (
    <StatusDot
      state={ui.state}
      label={false}
      title={`${tile.name}: ${tile.word ?? ui.word}`}
    />
  );
}

/** A tile's name: the text, or for a disk its folders one to a line. */
function Name({ tile }: { tile: TileData }) {
  if (!tile.paths)
    return <span className="min-w-0 break-words">{tile.name}</span>;
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      {tile.paths.map((p) => (
        <MiddlePath key={p} path={p} />
      ))}
    </span>
  );
}

/** A check as one row: the dot and name, with the detail under it. */
export function TileRow({ tile }: { tile: TileData }) {
  const openPlace = useOpenPlace();
  const ui = toneUi[tile.tone];
  return (
    <Item
      size="xs"
      render={<li data-tone={tile.tone} />}
      className={`flex-nowrap ${ui.row}`}
    >
      <Dot tile={tile} />
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-none w-full">
          <Name tile={tile} />
        </ItemTitle>
        <span className={`text-xs ${ui.detail}`}>{tile.detail}</span>
      </ItemContent>
      {tile.link && (
        <ItemActions>
          <Pill onClick={() => openPlace(tile.link!.path)}>
            {tile.link.label}
          </Pill>
        </ItemActions>
      )}
    </Item>
  );
}
