// The plan as it is kept: a row per entry of a Root folder, its status and tick in columns and the rest as JSON.
import type { Info } from "../probe/probe.ts";
import type { Kind } from "../metadata/types.ts";
import type { ParsedRelease } from "../release/types.ts";
import type { Resolution } from "../profiles/service.ts";
import type { SeriesMonitor } from "../library/rules.ts";

export type PlanState = "idle" | "scanning" | "planned" | "committing";
export type RowStatus = "matched" | "needs_choice" | "skipped";
export type SkipReason =
  "invalid" | "no_video" | "no_enabled_profile" | "not_on_tvdb";
export type Action = "create" | "fill" | "replace";
export type Left =
  "duplicate" | "path_occupied" | "unmatched" | "no_enabled_profile";
export type Source = "tag" | "name" | "chosen";
export type Outcome =
  "adopted" | "failed" | "skipped" | "not_chosen" | "unticked";
export type Filter =
  "all" | "needs_choice" | "matched" | "duplicate" | "replacement" | "skipped";
export type Step = "probing" | "matching" | "moving";

export interface Current {
  entry: string;
  step: Step;
  files: number | null;
  title: string | null;
}

export interface Match {
  tmdbId: number;
  /** A Series' TheTVDB id. */
  tvdbId: number | null;
  title: string;
  year: number | null;
  /** The tracked Title the files join; null when adopting adds it. */
  titleId: number | null;
  source: Source;
  /** The Title folder (not a path) the files are renamed into. */
  folder: string;
}

export interface Candidate {
  tmdbId: number;
  title: string;
  year: number | null;
  suggested: boolean;
  confident: boolean;
}

export interface Place {
  season: number;
  number: number;
}

export interface PlanFile {
  path: string;
  /** The full path the file gets in the naming scheme. */
  to: string;
  size: number;
  resolution: Resolution;
  profileKey: string | null;
  score: number;
  action: Action;
  heldScore: number | null;
  /** The files of the Version this one was planned to replace: nothing else is replaced. */
  heldFiles: number[];
  ticked: boolean;
  left: Left | null;
  subtitles: { from: string; to: string }[];
  /** A Series file's episodes; empty for a Movie file. */
  episodes: Place[];
  releaseName: string;
  /** null for a file that is left in place as unmatched or for want of a Profile. */
  parsed: ParsedRelease | null;
  probe: Info | null;
  misfit: boolean;
}

/** A probe a needs-choice row keeps, so that settling it does not read every file again. */
export interface Probed {
  path: string;
  info: Info;
  /** The file as it was probed, to tell whether the probe still holds. */
  size: number;
  modified: number;
}

export interface Row {
  id: number;
  status: RowStatus;
  ticked: boolean;
  kind: Kind;
  skipReason: SkipReason | null;
  /** The folder or loose file in the Root folder. */
  entry: string;
  /** The Root folder the entry sits in; `root` is the one its files are adopted into (a tracked Title's own). */
  entryRoot: string;
  root: string;
  match: Match | null;
  candidates: Candidate[];
  files: PlanFile[];
  probed: Probed[];
  outcome: Outcome | null;
  error: string | null;
  monitor: SeriesMonitor | null;
}

/** Whether the file would be adopted if its row is ticked. */
export const adopts = (f: PlanFile) => f.ticked && !f.left;

/** Whether a commit would adopt the row. A kept row has been through one. */
export const willAdopt = (r: Row) =>
  !r.outcome && r.status === "matched" && r.ticked && r.files.some(adopts);
