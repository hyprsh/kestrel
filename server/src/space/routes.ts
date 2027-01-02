import * as contract from "../api/contract/space.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Space } from "./space.ts";
import type { Trash } from "./trash.ts";

const iso = (at: number | null) =>
  at === null ? null : new Date(at).toISOString();

export function spaceHandlers(space: Space, trash: Trash): Handler[] {
  return [
    handle(contract.getSpace, () => {
      const {
        historySince,
        unreadServers,
        unidentifiedPlays,
        proposals,
        watchAhead,
        trash,
        ...rest
      } = space.overview();
      return {
        ...rest,
        history_since: iso(historySince),
        unread_servers: unreadServers,
        unidentified_plays: unidentifiedPlays,
        watch_ahead: watchAhead,
        proposals: proposals.map((p) => ({
          title_id: p.titleId,
          season: p.season,
          copy: p.copy,
          title: p.title,
          year: p.year,
          watched: p.watched,
          size: p.size,
          files: p.files,
          last_played_at: iso(p.lastPlayedAt),
          arrived_at: iso(p.arrivedAt)!,
          released_on: p.releasedOn,
          after_first: p.afterFirst,
        })),
        trash_size: trash.size,
        trash: trash.entries.map(({ expiresAt, ...e }) => ({
          ...e,
          expires_at: iso(expiresAt)!,
        })),
      };
    }),
    handle(contract.setKeep, ({ params, body }) =>
      space.setKeep(params.id, body.keep),
    ),
    handle(
      contract.freeSpace,
      ({ body, noTimeout }) => {
        noTimeout(); // Many files on a slow disk take longer than a request normally may
        return space.delete(
          body.items.map((i) => ({
            titleId: i.title_id,
            season: i.season,
            copy: i.copy ?? null,
          })),
          body.all_but_first,
        );
      },
      ["title"],
    ),
    handle(
      contract.undoTrash,
      async ({ params, noTimeout }) => {
        noTimeout(); // It waits for a change of the Title's files under way
        return trash.undo(params.id);
      },
      ["title"],
    ),
    handle(contract.deleteTrash, ({ body }) => trash.deleteNow(body.ids)),
  ];
}
