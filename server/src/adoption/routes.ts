import * as contract from "../api/contract/adoption.ts";
import { apiRoot, type Reply } from "../api/contract/route.ts";
import { cursorOf, readCursor } from "../api/cursor.ts";
import { invalidFields } from "../api/problem.ts";
import { type Context, handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import { provider } from "../library/routes.ts";
import type { Adoption, BulkRequest } from "./adoption.ts";
import { NotSettleable } from "./planner.ts";
import type { Row } from "./types.ts";

export interface AdoptionRoutesDeps {
  adoption: Adoption;
  baseUrl: string;
  /** Whether `GET /titles/{id}/poster` serves a poster: it is fetched when first asked for. */
  hasPoster: (titleId: number) => boolean;
}

const unsettleable = () =>
  invalidFields([
    {
      field: "tmdb_id",
      code: "invalid",
      message: "The row's files cannot be matched to that Title",
    },
  ]);

export function adoptionHandlers({
  adoption,
  baseUrl,
  hasPoster,
}: AdoptionRoutesDeps): Handler[] {
  const view = (): Reply<typeof contract.getAdoption> => {
    const {
      state,
      monitor,
      revision,
      progress,
      summary,
      error,
      scanned_at,
      result,
    } = adoption.get();
    return {
      state,
      monitor,
      revision,
      progress,
      summary,
      error,
      scanned_at: scanned_at === null ? null : iso(scanned_at),
      result,
    };
  };
  /** The plan as it is once the run has started, and where to follow it. */
  const started = async (
    run: Promise<void>,
    context: Context<unknown, unknown, unknown>,
  ) => {
    await run;
    context.headers.set("Location", `${baseUrl}${apiRoot}/adoption`);
    return view();
  };

  const rowView = ({
    match: m,
    ...r
  }: Row): Reply<typeof contract.patchAdoptionRow> => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    skip_reason: r.skipReason,
    entry: r.entry,
    ticked: r.ticked,
    monitor: r.monitor,
    match: m && {
      tmdb_id: m.tmdbId,
      tvdb_id: m.tvdbId,
      title: m.title,
      year: m.year,
      title_id: m.titleId,
      has_poster: m.titleId !== null && hasPoster(m.titleId),
      source: m.source,
      folder: m.folder,
    },
    candidates: r.candidates.map(({ tmdbId, ...c }) => ({
      tmdb_id: tmdbId,
      ...c,
    })),
    files: r.files.map((f) => ({
      path: f.path,
      to: f.to,
      size: f.size,
      resolution: f.resolution,
      profile_key: f.profileKey,
      score: f.score,
      action: f.action,
      held_score: f.heldScore,
      misfit: f.misfit,
      ticked: f.ticked,
      left: f.left,
      episodes: f.episodes,
      subtitles: f.subtitles,
    })),
    outcome: r.outcome,
    error: r.error,
  });

  return [
    handle(contract.getAdoption, view),
    handle(
      contract.patchAdoption,
      async ({ body }) => {
        await adoption.setMonitor(body.monitor);
        return view();
      },
      ["adoption"],
    ),
    handle(contract.discardAdoption, () => adoption.discard(), ["adoption"]),
    handle(
      contract.scanAdoption,
      (context) => started(adoption.scan(context.body?.root_folders), context),
      ["adoption"],
    ),
    handle(contract.listAdoptionRows, ({ query }) => {
      const offset = readCursor(query.cursor);
      const { items, total, counts } = adoption.rows(
        query.filter,
        query.outcome,
        offset,
        query.limit,
      );
      const end = offset + items.length;
      return {
        items: items.map(rowView),
        next_cursor: end < total ? cursorOf(end) : null,
        total,
        counts,
      };
    }),
    handle(
      contract.bulkAdoptionRows,
      async ({ body, noTimeout }) => {
        // Accepting suggestions plans every row anew against the providers.
        noTimeout();
        const { action, monitor, row_ids, filter } = body;
        const bad = (field: string, message: string) =>
          invalidFields([{ field, code: "required", message }]);
        if (action === "set_monitor" && !monitor)
          throw bad("monitor", "monitor is all, future or none");
        if (row_ids?.length && filter)
          throw bad("filter", "Name row_ids or a filter, not both");
        if (!row_ids?.length && !filter)
          throw bad("row_ids", "Name the rows with row_ids or a filter");
        const request: BulkRequest = {
          action,
          monitor,
          rowIds: row_ids,
          filter,
        };
        const { revision, items } = await adoption.bulk(request);
        return {
          revision,
          items: items.map(({ rowId, skipReason, ...item }) => ({
            row_id: rowId,
            skip_reason: skipReason,
            ...item,
          })),
        };
      },
      ["adoption"],
    ),
    handle(
      contract.patchAdoptionRow,
      async ({ params, body, noTimeout }) => {
        noTimeout();
        try {
          return rowView(await provider(adoption.patchRow(params.id, body)));
        } catch (error) {
          if (error instanceof NotSettleable) throw unsettleable();
          throw error;
        }
      },
      ["adoption"],
    ),
    handle(
      contract.commitAdoption,
      (context) =>
        started(
          adoption.commit(context.body.revision, context.body.monitor),
          context,
        ),
      ["adoption"],
    ),
    handle(
      contract.retryAdoption,
      (context) => started(adoption.retry(), context),
      ["adoption"],
    ),
    handle(
      contract.reopenAdoption,
      async () => (await adoption.reopen(), view()),
      ["adoption"],
    ),
  ];
}
