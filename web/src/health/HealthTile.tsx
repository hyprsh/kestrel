// chrome: domain-visual
// The health tile: a status dot, a name and one detail line. A failing tile turns red and an amber one amber; no
// component is a tinted name-and-detail card (audit, Overview). On a phone the same data is a list row.
import { Pill } from "../components/Pill";
import { StatusDot } from "../components/StatusDot";
import { MiddlePath } from "../layout/MiddlePath";
import { useOpenPlace } from "../place";

export type Tone = "ok" | "failing" | "paused" | "low" | "idle" | "update";

const toneUi: Record<
  Tone,
  {
    state: "success" | "error" | "warning" | "neutral" | "info";
    tile: string;
    detail: string;
    word: string;
  }
> = {
  ok: {
    state: "success",
    tile: "border-border",
    detail: "text-muted-foreground",
    word: "ok",
  },
  failing: {
    state: "error",
    tile: "border-destructive bg-destructive/5",
    detail: "text-destructive",
    word: "failing",
  },
  paused: {
    state: "warning",
    tile: "border-amber-500 bg-amber-500/10",
    detail: "text-amber-700 dark:text-amber-400",
    word: "paused",
  },
  low: {
    state: "warning",
    tile: "border-amber-500 bg-amber-500/10",
    detail: "text-amber-700 dark:text-amber-400",
    word: "low",
  },
  idle: {
    state: "neutral",
    tile: "border-border",
    detail: "text-muted-foreground",
    word: "off",
  },
  update: {
    state: "info",
    tile: "border-blue-600 bg-blue-500/10",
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
  if (!tile.paths) return <span className="min-w-0 truncate">{tile.name}</span>;
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      {tile.paths.map((p) => (
        <MiddlePath key={p} path={p} />
      ))}
    </span>
  );
}

/** A tile on a desktop: the dot and name over the detail. */
export function Tile({ tile }: { tile: TileData }) {
  const openPlace = useOpenPlace();
  const ui = toneUi[tile.tone];
  return (
    <li
      data-tone={tile.tone}
      className={`flex min-w-0 flex-col gap-1.5 rounded-lg border px-3.5 py-3 ${ui.tile}`}
    >
      <span className="flex min-w-0 items-center gap-2 font-medium">
        <Dot tile={tile} />
        <Name tile={tile} />
      </span>
      <span className={`text-xs ${ui.detail}`}>{tile.detail}</span>
      {tile.link && (
        <span>
          <Pill onClick={() => openPlace(tile.link!.path)}>
            {tile.link.label}
          </Pill>
        </span>
      )}
    </li>
  );
}

/** A tile on a phone: one row, the name with its detail beside it. */
export function TileRow({ tile }: { tile: TileData }) {
  const openPlace = useOpenPlace();
  const ui = toneUi[tile.tone];
  return (
    <li
      data-tone={tile.tone}
      className={`flex items-center gap-2.5 border-b border-border px-4 py-2.5 ${tile.tone === "failing" ? "bg-destructive/5" : tile.tone === "paused" || tile.tone === "low" ? "bg-amber-500/10" : ""}`}
    >
      <Dot tile={tile} />
      {tile.paths ? (
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Name tile={tile} />
          <span className={`text-xs ${ui.detail}`}>{tile.detail}</span>
        </span>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{tile.name}</span>
          <span className={`text-xs max-w-[60%] text-right ${ui.detail}`}>
            {tile.detail}
          </span>
        </>
      )}
      {tile.link && (
        <Pill onClick={() => openPlace(tile.link!.path)}>
          {tile.link.label}
        </Pill>
      )}
    </li>
  );
}
