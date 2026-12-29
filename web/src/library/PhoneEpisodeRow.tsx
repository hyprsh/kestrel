// chrome: domain-visual
// An episode on a phone: its name over its state in words, a button that opens a sheet with each Version's actions.
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { Episode } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { Drawer, DrawerTitle } from "../components/Drawer";
import { Entity } from "../components/Entity";
import { RowDeleteConfirm } from "./DeleteFiles";
import {
  EpisodeMenu,
  EpisodeTick,
  type EpisodeActions,
} from "./EpisodeActions";
import { EpisodeFilePopover } from "./EpisodeFilePopover";
import { airedText, grabOf } from "./cellDetail";
import { episodeCellView, useCellItems } from "./cellItems";
import { episodeCode, episodeRow } from "./episodes";
import { cellOf, type SlotInfo } from "./slots";

type State = { name: string; say: string; kind: string };

/** An episode's Versions in one line: "Have in HD and 4K", "HD downloading 40% · 4K wanted", "Airs Jan 20". */
function stateLine(episode: Episode, states: State[]): string {
  if (states.length === 0) return "";
  if (states.every((s) => s.kind === "out"))
    return episode.air_date ? airedText(episode.air_date) : "Not out yet";
  const one = states.every((s) => s.say === states[0].say);
  if (one)
    return states.length > 1
      ? `${states[0].say} in ${states.map((s) => s.name).join(" and ")}`
      : states[0].say;
  return states
    .filter((s) => s.kind !== "done")
    .map((s) => `${s.name} ${s.say.charAt(0).toLowerCase()}${s.say.slice(1)}`)
    .join(" · ");
}

export function PhoneEpisodeRow({
  episode,
  slots,
  index,
  found,
  grabs,
  actions,
  onFocus,
}: {
  episode: Episode;
  slots: SlotInfo[];
  index: number;
  found: boolean;
  grabs: Map<string, QueueItem>;
  actions: EpisodeActions;
  onFocus: () => void;
}) {
  const [sheet, setSheet] = useState(false);
  const items = useCellItems(actions);
  const code = episodeCode(episode);
  const at = episodeRow(episode.id);
  const primary = episode.primary_name || episode.name || "TBA";
  const ticking = actions.selection.active;
  const ticked = actions.selection.has(episode.id);
  const versions = slots.flatMap((s) => {
    const version = actions.versions.find((v) => v.slot === s.key);
    const view = episodeCellView(episode, s.key, grabOf(grabs, s.key, episode));
    const cell = cellOf(episode, s.key);
    return version && view && cell ? [{ s, version, view, cell }] : [];
  });
  const line = stateLine(
    episode,
    versions.map(({ s, view }) => ({
      name: s.name,
      say: view.say,
      kind: view.kind,
    })),
  );
  return (
    <>
      <div
        role="row"
        aria-label={`${code} ${primary}`}
        data-row={index}
        data-episode={episode.id}
        data-monitored={episode.monitored ? "on" : "off"}
        data-selected={ticked ? "" : undefined}
        aria-current={found ? "true" : undefined}
        className={`flex min-h-14 items-center gap-2 border-t border-border px-3 ${
          found
            ? "bg-blue-500/10 ring-2 ring-blue-600 ring-inset"
            : ticked
              ? "bg-foreground/10"
              : ""
        }`}
      >
        {ticking && (
          <EpisodeTick
            actions={actions}
            episode={episode}
            tabIndex={0}
            onFocus={onFocus}
          />
        )}
        <span role="cell" className="flex min-w-0 flex-1">
          <button
            type="button"
            aria-haspopup={ticking ? undefined : "dialog"}
            data-cell=""
            onFocus={onFocus}
            onClick={() =>
              ticking ? actions.selection.toggle(episode.id) : setSheet(true)
            }
            className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-(--ring)"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className={`truncate text-sm ${episode.monitored ? "" : "text-muted-foreground"}`}
              >
                {episode.number}. {primary}
              </span>
              <span className="text-xs text-muted-foreground">{line}</span>
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          </button>
        </span>
      </div>
      <RowDeleteConfirm deletes={actions.deletes} at={at} />
      {/* The delete confirmation shows under the row, so the sheet steps aside for it. */}
      <Drawer
        show={sheet && actions.deletes.pending?.at !== at}
        onDismiss={() => setSheet(false)}
        aria-label={`${code} · ${primary}`}
      >
        <div className="flex flex-col gap-1 px-2 pt-1 pb-6">
          <div className="flex items-center gap-2 px-3 pt-1">
            <DrawerTitle className="min-w-0 flex-1 text-base font-semibold tracking-tight">
              {`${code} · ${primary}`}
            </DrawerTitle>
            <EpisodeMenu actions={actions} episode={episode} />
          </div>
          <p className="px-3 pb-2 text-[13px]/4 text-muted-foreground">
            {[episode.air_date && airedText(episode.air_date), line]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {versions.map(({ s, version, view, cell }) => {
            const file = cell.file;
            return (
              <div key={s.key} className="flex flex-col">
                {file && (
                  <EpisodeFilePopover
                    label={`${code} ${s.name}`}
                    heading={`${code} · ${s.name}`}
                    cell={cell}
                    file={file}
                    onUpgrade={() => actions.upgrade(version, episode)}
                    onManual={() =>
                      actions.manual(
                        version,
                        { season: episode.season, episode_ids: [episode.id] },
                        code,
                      )
                    }
                    trigger={
                      <Entity as="button">
                        <Entity.Content
                          title={`${s.name} · ${view.say}`}
                          description="File details and Upgrade"
                        />
                      </Entity>
                    }
                  />
                )}
                {!file &&
                  items.episode(version, episode, view).map((m) => (
                    <Entity
                      key={m.label}
                      as="button"
                      disabled={m.disabled}
                      left={
                        <m.icon
                          aria-hidden
                          className="size-4 text-muted-foreground"
                        />
                      }
                      onClick={() => {
                        setSheet(false);
                        m.onSelect();
                      }}
                    >
                      <Entity.Content
                        title={m.label}
                        description={m.disabled && m.reason ? m.reason : m.sub}
                      />
                    </Entity>
                  ))}
              </div>
            );
          })}
        </div>
      </Drawer>
    </>
  );
}
