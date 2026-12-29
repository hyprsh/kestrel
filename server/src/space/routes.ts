import * as contract from "../api/contract/space.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Space } from "./space.ts";

const iso = (at: number | null) =>
  at === null ? null : new Date(at).toISOString();

export function spaceHandlers(space: Space): Handler[] {
  return [
    handle(contract.getSpace, () => {
      const { historySince, unidentifiedPlays, proposals, ...rest } =
        space.overview();
      return {
        ...rest,
        history_since: iso(historySince),
        unidentified_plays: unidentifiedPlays,
        proposals: proposals.map((p) => ({
          title_id: p.titleId,
          season: p.season,
          title: p.title,
          year: p.year,
          rule: p.rule,
          size: p.size,
          files: p.files,
          last_played_at: iso(p.lastPlayedAt),
          arrived_at: iso(p.arrivedAt)!,
        })),
      };
    }),
    handle(contract.setSpaceRules, ({ body }) => space.setRules(body)),
    handle(contract.setKeep, ({ params, body }) =>
      space.setKeep(params.id, body.keep),
    ),
    handle(
      contract.freeSpace,
      ({ body }) =>
        space.delete(
          body.items.map((i) => ({ titleId: i.title_id, season: i.season })),
        ),
      ["title"],
    ),
  ];
}
