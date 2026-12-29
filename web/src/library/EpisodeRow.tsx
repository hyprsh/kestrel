// chrome: domain-visual
// An episode: its name over its state in words, a button that opens a sheet with each Version's actions.
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Episode } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { Drawer, DrawerTitle } from "../components/Drawer";
import { Entity } from "../components/Entity";
import { usePhone } from "../responsive";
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

/** An episode's Versions in one line: "Have in HD and 4K", "Have in HD · 4K Wanted", "Airs Jan 20". */
function stateLine(episode: Episode, states: State[]): string {
  if (states.length === 0) return "";
  if (states.every((s) => s.kind === "out")) {
    const on = episode.air_date;
    return on && on > new Date().toISOString().slice(0, 10)
      ? `Airs ${airedText(on)}`
      : "Not out yet";
  }
  const names = (of: State[]) => of.map((s) => s.name).join(" and ");
  if (states.every((s) => s.say === states[0].say))
    return states.length > 1
      ? `${states[0].say} in ${names(states)}`
      : states[0].say;
  const have = states.filter((s) => s.kind === "done");
  return [
    have.length > 0 ? `Have in ${names(have)}` : null,
    ...states
      .filter((s) => s.kind !== "done")
      // "Not wanted in 4K" already names its Version.
      .map((s) => (s.say.endsWith(s.name) ? s.say : `${s.name} ${s.say}`)),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function EpisodeRow({
  episode,
  slots,
  index,
  tabbable,
  found,
  grabs,
  actions,
  onFocus,
}: {
  episode: Episode;
  slots: SlotInfo[];
  index: number;
  /** Whether this is the row Tab stops on: a wide screen's list has one stop, the cursor's row. */
  tabbable: boolean;
  found: boolean;
  grabs: Map<string, QueueItem>;
  actions: EpisodeActions;
  onFocus: () => void;
}) {
  const phone = usePhone();
  const [sheet, setSheet] = useState(false);
  const items = useCellItems(actions);
  const code = episodeCode(episode);
  const at = episodeRow(episode.id);
  const primary = episode.primary_name || episode.name || "TBA";
  const original = episode.name && episode.name !== primary;
  // The delete confirmation shows under the row: the sheet gets out of its way, for good.
  const deleting = actions.deletes.pending?.at === at;
  // It takes the focus, and the row has it back once it is gone.
  const button = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (deleting) setSheet(false);
    else if (asked.current) button.current?.focus();
    asked.current = deleting;
  }, [deleting]);
  const ticking = actions.selection.active;
  const ticked = actions.selection.has(episode.id);
  const versions = slots.flatMap((s) => {
    const version = actions.versions.find((v) => v.slot === s.key);
    const view = episodeCellView(episode, s.key, grabOf(grabs, s.key, episode));
    const cell = cellOf(episode, s.key);
    return version && view && cell ? [{ s, version, view, cell }] : [];
  });
  // What both Versions offer alike (Monitor, Open in Activity) is listed once.
  const offered = new Set<string>();
  const choices = versions.map(({ s, version, view, cell }) => ({
    s,
    version,
    view,
    cell,
    list: cell.file
      ? []
      : items.episode(version, episode, view).filter((m) => {
          if (offered.has(m.label)) return false;
          offered.add(m.label);
          return true;
        }),
  }));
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
        className={`group/row flex min-h-14 items-center gap-2 border-t border-border px-3 ${
          found
            ? "bg-blue-500/10 ring-2 ring-blue-600 ring-inset"
            : ticked
              ? "bg-foreground/10"
              : ""
        }`}
      >
        {/* A wide screen has the box on every row too, a mouse's only on the pointed-at or focused one; a phone only while ticking. */}
        {(ticking || !phone) && (
          <span
            className={`flex ${ticking ? "" : "pointer-fine:opacity-0 pointer-fine:group-hover/row:opacity-100 pointer-fine:group-focus-within/row:opacity-100"}`}
          >
            <EpisodeTick
              actions={actions}
              episode={episode}
              tabIndex={phone ? 0 : -1}
              onFocus={onFocus}
            />
          </span>
        )}
        <span role="cell" className="flex min-w-0 flex-1">
          <button
            ref={button}
            type="button"
            aria-haspopup={ticking ? undefined : "dialog"}
            data-cell=""
            tabIndex={phone || tabbable ? 0 : -1}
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
                {episode.number}.{" "}
                <span
                  title={
                    episode.placeholder
                      ? "Not listed on TheTVDB yet"
                      : undefined
                  }
                >
                  {primary}
                </span>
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
      {/* The sheet's keys are its own: a letter pressed in it must not tick or search the rows behind. */}
      <div className="contents" onKeyDown={(e) => e.stopPropagation()}>
        <Drawer
          show={sheet}
          onDismiss={() => setSheet(false)}
          aria-label={`${code} · ${primary}`}
          returnFocus={!deleting}
        >
          <div className="flex flex-col gap-1 px-2 pt-1 pb-6">
            <div className="flex items-center gap-2 px-3 pt-1">
              <DrawerTitle className="min-w-0 flex-1 text-base font-semibold tracking-tight">
                {`${code} · ${primary}`}
              </DrawerTitle>
              <EpisodeMenu actions={actions} episode={episode} />
            </div>
            {original && (
              <p className="px-3 text-[13px]/4 text-muted-foreground">
                {episode.name}
              </p>
            )}
            <p className="px-3 pb-2 text-[13px]/4 text-muted-foreground">
              {[
                !line.startsWith("Airs") &&
                  episode.air_date &&
                  airedText(episode.air_date),
                line,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {choices.map(({ s, version, view, cell, list }) => {
              const file = cell.file;
              return (
                <div key={s.key} className="flex flex-col">
                  {file && (
                    <EpisodeFilePopover
                      label={`${code} ${s.name}`}
                      heading={`${code} · ${s.name}`}
                      cell={cell}
                      file={file}
                      onUpgrade={() => {
                        setSheet(false);
                        actions.upgrade(version, episode);
                      }}
                      onManual={() => {
                        setSheet(false);
                        actions.manual(
                          version,
                          { season: episode.season, episode_ids: [episode.id] },
                          code,
                        );
                      }}
                      trigger={
                        <button
                          type="button"
                          className="flex cursor-pointer flex-col rounded-lg px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-(--ring)"
                        >
                          <span className="text-sm font-medium">{`${s.name} · ${view.say}`}</span>
                          <span className="text-[13px]/4 text-muted-foreground">
                            File details and Upgrade
                          </span>
                        </button>
                      }
                    />
                  )}
                  {list.map((m) => (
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
      </div>
    </>
  );
}
