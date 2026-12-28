// The Episode and Season result rows of the Library list (see useEpisodeResults.ts), above the Titles: the poster, which
// Series and episode or season, its state, and Search and Manual… on the row. They are options of the list's cursor
// listbox, so j/k reach them, `s` and `m` act on the one under the cursor and Enter opens the Title on that season.
import { TableCell, TableRow } from "@/components/ui/table";
import { Entity } from "../components/Entity";
import type { ReactNode } from "react";
import type { Episode } from "../api/queries";
import { TitlePoster } from "../poster";
import {
  ManualButton,
  RowButtons,
  wantedIn,
  type EpisodeActions,
} from "./EpisodeActions";
import type { EpisodeHit } from "./useEpisodeResults";
import { episodeCode, seasonName, seasonStanding } from "./episodes";
import { toneText, type Tone } from "./rowState";
import type { EpisodeVersion } from "./episodes";
import { Button } from "../components/Button";
import { cellOf } from "./slots";
import { restCells } from "./TitleTable";

type State = "wanted" | "downloading" | "unreleased" | "unmonitored" | "filled";

export const hitDomId = (h: EpisodeHit) => `hit-${h.key}`;

/** What the episode's state says, toned: Wanted (in which Slot, when only one is), downloading, or what it holds. */
function episodeState(
  e: Episode,
  versions: readonly EpisodeVersion[],
): { text: string; tone: Tone; state: State } {
  const states = versions.map((v) => ({
    name: v.slotName,
    s: cellOf(e, v.slot)?.state,
  }));
  const some = (state: string) => states.filter((x) => x.s === state);
  const which = (xs: typeof states) =>
    versions.length > 1 && xs.length < states.length ? ` in ${xs[0].name}` : "";
  if (some("wanted").length > 0)
    return {
      text: `Wanted${which(some("wanted"))}`,
      tone: "warning",
      state: "wanted",
    };
  if (some("downloading").length > 0)
    return {
      text: `Downloading${which(some("downloading"))}`,
      tone: "info",
      state: "downloading",
    };
  if (some("unreleased").length > 0)
    return { text: "Not out yet", tone: "quiet", state: "unreleased" };
  if (states.length > 0 && states.every((x) => x.s === "unmonitored"))
    return { text: "Unmonitored", tone: "quiet", state: "unmonitored" };
  return { text: "Filled", tone: "quiet", state: "filled" };
}

type Props = {
  hits: EpisodeHit[];
  /** The cursor's result, or null while it is on a Title. */
  current: EpisodeHit | null;
  actionsOf: (
    hit: EpisodeHit,
  ) => Pick<EpisodeActions, "versions" | "search" | "upgrade" | "manual">;
  /** A click on a row (not on its buttons). */
  onPick: (hit: EpisodeHit) => void;
  phone: boolean;
  /** As rows of the desktop's table rather than of the phone's list. */
  table?: boolean;
};

const heading = (text: string, table: boolean): ReactNode =>
  table ? (
    <tr role="presentation" data-lead="">
      <td colSpan={4} className="text-xs px-3 pt-3 pb-1 text-muted-foreground">
        {text}
      </td>
      {restCells}
    </tr>
  ) : (
    <li
      role="presentation"
      className="text-xs px-2.5 pt-2.5 pb-1 text-muted-foreground"
    >
      {text}
    </li>
  );

/** The result rows, under a heading each for Episode and Season; the Titles' own heading follows them. */
export function EpisodeHitRows({
  hits,
  current,
  actionsOf,
  onPick,
  phone,
  table = false,
}: Props) {
  if (hits.length === 0) return null;
  const episodes = hits.filter((h) => h.kind === "episode");
  const seasons = hits.filter((h) => h.kind === "season");
  const row = (h: EpisodeHit) => {
    const actions = actionsOf(h);
    const slots = h.versions.map((v) => v.slot);
    const code = h.episode ? episodeCode(h.episode) : null;
    let line: { text: string; tone: Tone };
    if (h.episode) {
      const state = episodeState(h.episode, h.versions);
      line = {
        text: [
          h.episode.primary_name || h.episode.name || "TBA",
          state.text,
        ].join(" · "),
        tone: state.tone,
      };
    } else {
      const st = seasonStanding(h.episodes, slots);
      line = {
        text: [
          `${st.filled} of ${st.total}`,
          st.downloading > 0 ? `${st.downloading} downloading` : null,
          st.wanted > 0 ? `${st.wanted} Wanted` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        tone: st.wanted > 0 ? "warning" : "quiet",
      };
    }
    const on = current?.key === h.key;
    const poster = (
      <TitlePoster
        id={h.title.id}
        hasPoster={h.title.has_poster}
        size={phone ? "md" : "sm"}
      />
    );
    // The buttons are the row's own: a click on them does not also pick the row.
    const buttons = (
      <span
        className="flex items-center justify-end gap-1"
        onClick={(e) => e.stopPropagation()}
      >
        {h.episode ? (
          <RowButtons actions={actions} episode={h.episode} />
        ) : (
          <SeasonButtons
            actions={actions}
            season={h.season}
            episodes={h.episodes}
          />
        )}
      </span>
    );
    const title = (
      <span className="block truncate">
        {h.title.title}{" "}
        <span className="text-[13px]/4 font-normal text-muted-foreground">
          {code ?? seasonName(h.season)}
        </span>
      </span>
    );
    const description = (
      <span className={`block truncate ${toneText[line.tone]}`}>
        {line.text}
      </span>
    );
    if (table)
      return (
        <TableRow
          key={h.key}
          id={hitDomId(h)}
          // chrome-ok: a row of the cursor listbox; Select and Combobox are pickers
          role="option"
          aria-selected={on}
          aria-current={on ? "true" : undefined}
          data-state={on ? "selected" : undefined}
          data-nav={`lib-${hits.indexOf(h)}`}
          data-lead=""
          className="cursor-pointer"
          onClick={() => onPick(h)}
        >
          <TableCell />
          <TableCell>
            <span className="flex items-center gap-3">
              {poster}
              <span className="min-w-0">
                <span className="block font-medium">{title}</span>
                {description}
              </span>
            </span>
          </TableCell>
          {/* The type column's cell, then the buttons over status and versions. */}
          <TableCell className="p-0 max-[90rem]:hidden" />
          <TableCell colSpan={2}>{buttons}</TableCell>
          <TableCell className="p-0 max-xl:hidden" />
          <TableCell className="p-0 max-lg:hidden" />
        </TableRow>
      );
    return (
      <Entity
        key={h.key}
        as="li"
        id={hitDomId(h)}
        // chrome-ok: a row of the cursor listbox; Select and Combobox are pickers
        role="option"
        aria-selected={on}
        current={on && !phone}
        data-nav={`lib-${hits.indexOf(h)}`}
        onClick={() => onPick(h)}
        left={poster}
        right={buttons}
      >
        <Entity.Content fill title={title} description={description} />
      </Entity>
    );
  };
  return (
    <>
      {episodes.length > 0 && heading("Episode", table)}
      {episodes.map(row)}
      {seasons.length > 0 && heading("Season", table)}
      {seasons.map(row)}
      {heading("Title", table)}
    </>
  );
}

/** A season result's buttons: Search N (its Wanted episodes) and Manual…. */
function SeasonButtons({
  actions,
  season,
  episodes,
}: {
  actions: Pick<EpisodeActions, "versions" | "search" | "upgrade" | "manual">;
  season: number;
  episodes: Episode[];
}) {
  const name = seasonName(season);
  const wanted = episodes.filter((e) =>
    actions.versions.some((v) => cellOf(e, v.slot)?.state === "wanted"),
  ).length;
  return (
    <>
      <Button
        variant="secondary"
        size="tiny"
        aria-label={`Search ${name}`}
        tabIndex={-1}
        disabled={!wantedIn(episodes, actions.versions)}
        onClick={() => actions.search(episodes, name, () => ({ season }))}
      >
        {wanted > 0 ? `Search ${wanted}` : "Search"}
      </Button>
      <ManualButton
        versions={actions.versions}
        text="Manual…"
        name={`Manual Search ${name}`}
        keyboard={false}
        size="tiny"
        onPick={(v) => actions.manual(v, { season }, name)}
      />
    </>
  );
}
