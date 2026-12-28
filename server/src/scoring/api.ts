import type { Reply } from "../api/contract/route.ts";
import * as contract from "../api/contract/trash.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import type { Updates } from "./updates.ts";

export function trashHandlers(updates: Updates): Handler[] {
  const settings = (): Reply<typeof contract.getTrashSettings> => {
    const s = updates.status();
    return {
      auto_update: s.autoUpdate,
      commit: s.commit,
      committed_at: iso(Date.parse(s.committedAt)),
      checked_at: s.checkedAt === null ? null : iso(s.checkedAt),
    };
  };
  return [
    handle(contract.getTrashSettings, settings),
    handle(contract.patchTrashSettings, ({ body }) => {
      if (body.auto_update !== undefined)
        updates.setAutoUpdate(body.auto_update);
      return settings();
    }),
    handle(contract.updateTrash, () => updates.requestUpdate()),
  ];
}
