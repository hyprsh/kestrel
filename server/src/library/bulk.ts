// POST /titles/bulk: one change over many Titles, each answered for on its own, so that one failing stops none.
import type { Acquire } from "../acquire/acquire.ts";
import * as contract from "../api/contract/library.ts";
import type { Infer } from "../api/contract/schema.ts";
import { invalidFields, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import {
  type History,
  nameTitles,
  type NewEvent,
  resolutionName,
} from "../history/history.ts";
import { triggerNow, withTrigger } from "../history/trigger.ts";
import type { Profiles } from "../profiles/service.ts";
import type { Refresher } from "./refresh.ts";
import type { Library, TitleDetail } from "./service.ts";

export interface BulkDeps {
  library: Library;
  history: History;
  profiles: Profiles;
  refresher: Refresher;
  acquire: Pick<Acquire, "searchWanted">;
  remove: (titleId: number, deleteFiles: boolean) => Promise<void>;
  removeVersion: (
    titleId: number,
    resolution: "hd" | "uhd",
    deleteFiles: boolean,
  ) => Promise<void>;
  /** A frozen Title no longer counts as gone upstream. */
  settled?: (titleId: number) => void;
  kickSearch: () => void;
}

type Item = Infer<typeof contract.bulkTitles.response>["items"][number];
type Reason = NonNullable<Item["reason"]>;

const messages: Record<
  Exclude<Reason, "download_client" | "internal">,
  string
> = {
  unchanged: "Already as asked",
  not_found: "No such Title",
  no_version: "Has no such Version",
  slot_taken: "Already has that Version",
  profile_kind: "The Profile does not apply to this kind of Title",
  nothing_wanted: "Nothing Wanted",
  frozen: "Metadata frozen",
};

export function bulkHandler({
  library,
  history,
  profiles,
  refresher,
  acquire,
  remove,
  removeVersion,
  settled,
  kickSearch,
}: BulkDeps): Handler {
  const changed = (title_id: number): Item => ({
    title_id,
    outcome: "changed",
    reason: null,
    message: null,
  });
  const skipped = (title_id: number, reason: keyof typeof messages): Item => ({
    title_id,
    outcome: "skipped",
    reason,
    message: messages[reason],
  });

  return handle(
    contract.bulkTitles,
    async ({ body }) => {
      const missing = (field: string) =>
        invalidFields([
          {
            field,
            code: "required",
            message: `\`${body.action}\` needs ${field}`,
          },
        ]);
      const need = <T>(value: T | undefined, field: string): T => {
        if (value === undefined) throw missing(field);
        return value;
      };
      if (!body.title_ids.length) throw missing("title_ids");
      const withFiles = body.delete_files ? " and deleted the files" : "";

      const ids = [...new Set(body.title_ids)];
      /** What the Log says of it: `message` ends before the Titles' names. Null for an action the Log has no entry of. */
      let entry:
        | ((titles: string) => Pick<NewEvent, "kind" | "message" | "data">)
        | null = null;
      let act: (d: TitleDetail) => Item | Promise<Item>;
      if (body.action === "monitor") {
        const monitored = need(body.monitored, "monitored");
        const mode = body.series_monitor;
        if (mode !== undefined && (mode === "none") === monitored) {
          throw invalidFields([
            {
              field: "series_monitor",
              code: "invalid",
              message: "series_monitor contradicts monitored",
            },
          ]);
        }
        entry = (titles) => ({
          kind: "monitoring",
          message: `Turned monitoring ${monitored ? "on" : "off"} for ${titles}`,
          data: { monitored, series_monitor: mode },
        });
        act = (d) => {
          if (d.kind === "movie") {
            if (d.monitored === monitored) return skipped(d.id, "unchanged");
            library.patch(d.id, { monitored });
          } else {
            const next = monitored
              ? (mode ??
                (d.series_monitor === "none" ? "all" : d.series_monitor!))
              : "none";
            if (d.series_monitor === next) return skipped(d.id, "unchanged");
            library.patch(d.id, { series_monitor: next });
          }
          return changed(d.id);
        };
      } else if (
        body.action === "switch_profile" ||
        body.action === "add_version"
      ) {
        const resolution = need(body.resolution, "resolution");
        const key = need(body.profile_key, "profile_key");
        const profile = profiles.list().find((p) => p.key === key);
        // Refuses the whole call; which kinds of Title the Profile covers is checked Title by Title.
        if (!profile?.enabled || profile.resolution !== resolution) {
          throw invalidFields([
            {
              field: "profile_key",
              code: "invalid",
              message: `No enabled ${resolution.toUpperCase()} Profile has that key`,
            },
          ]);
        }
        const version = resolutionName(resolution);
        entry = (titles) => ({
          ...(body.action === "add_version"
            ? {
                kind: "version_added",
                message: `Added a Version in ${version} under ${profile.name} to ${titles}`,
              }
            : {
                kind: "version_changed",
                message: `Switched the ${version} Version of ${titles} to ${profile.name}`,
              }),
          data: { resolution, profile: key },
        });
        act = (d) => {
          const current = d.versions[resolution];
          if (body.action === "add_version" && current)
            return skipped(d.id, "slot_taken");
          if (body.action === "switch_profile") {
            if (!current) return skipped(d.id, "no_version");
            if (current.profile_key === key) return skipped(d.id, "unchanged");
          }
          try {
            library.putVersion(d.id, resolution, key);
          } catch (error) {
            if (error instanceof Problem && error.status === 422)
              return skipped(d.id, "profile_kind");
            throw error;
          }
          return changed(d.id);
        };
      } else if (body.action === "remove_version") {
        const resolution = need(body.resolution, "resolution");
        entry = (titles) => ({
          kind: "version_removed",
          message: `Removed the ${resolutionName(resolution)} Version from ${titles}${withFiles}`,
          data: { resolution, delete_files: body.delete_files || undefined },
        });
        act = async (d) => {
          if (!d.versions[resolution]) return skipped(d.id, "no_version");
          await removeVersion(d.id, resolution, !!body.delete_files);
          return changed(d.id);
        };
      } else if (body.action === "search") {
        const due = acquire.searchWanted(body.title_ids);
        if (due.size) kickSearch();
        act = (d) =>
          due.has(d.id) ? changed(d.id) : skipped(d.id, "nothing_wanted");
      } else if (body.action === "refresh") {
        act = (d) => {
          if (d.metadata_frozen) return skipped(d.id, "frozen");
          refresher.enqueue(d.id);
          return changed(d.id);
        };
      } else if (body.action === "freeze") {
        const frozen = need(body.frozen, "frozen");
        act = (d) => {
          if (d.metadata_frozen === frozen) return skipped(d.id, "unchanged");
          library.patch(d.id, { metadata_frozen: frozen });
          if (frozen) settled?.(d.id);
          return changed(d.id);
        };
      } else {
        entry = (titles) => ({
          kind: "title_removed",
          message: `Removed ${titles} from the Library${withFiles}`,
          data: { delete_files: body.delete_files || undefined },
        });
        act = async (d) => {
          await remove(d.id, !!body.delete_files);
          return changed(d.id);
        };
      }

      const items: Item[] = [];
      const titles: { id: number; name: string }[] = [];
      const change = async (id: number) => {
        try {
          const d = library.detail(id);
          const item = await act(d);
          items.push(item);
          if (item.outcome === "changed") titles.push({ id, name: d.title });
        } catch (error) {
          if (error instanceof Problem && error.status === 404)
            items.push(skipped(id, "not_found"));
          else if (
            error instanceof Problem &&
            error.code === "upstream_unavailable"
          )
            items.push({
              title_id: id,
              outcome: "failed",
              reason: "download_client",
              message: error.message,
            });
          else {
            console.error(`bulk ${body.action} of Title ${id} failed:`, error);
            items.push({
              title_id: id,
              outcome: "failed",
              reason: "internal",
              message: "The change failed",
            });
          }
        }
      };
      // One Title's change is that Title's own entry.
      const recorded: NewEvent[] | undefined =
        entry && ids.length > 1 ? [] : undefined;
      await withTrigger({ ...triggerNow()!, bulk: recorded }, async () => {
        for (const id of ids) await change(id);
      });
      if (entry && recorded && titles.length) {
        const { text, data } = nameTitles(titles);
        const said = entry(
          `${titles.length} Title${titles.length > 1 ? "s" : ""}`,
        );
        const misfits = recorded.filter((e) => e.kind === "file_misfit").length;
        history.record({
          kind: said.kind,
          message: `${said.message}${misfits ? `; ${misfits} file${misfits > 1 ? "s" : ""} no longer fit${misfits > 1 ? "" : "s"}` : ""}: ${text}`,
          reason: "chosen by hand: a bulk change",
          data: { ...said.data, ...data },
        });
      }
      return { items };
    },
    ["title"],
  );
}
