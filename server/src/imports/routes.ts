import * as contract from "../api/contract/imports.ts";
import { notFound } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Library } from "../library/service.ts";
import type { createCleanup } from "./cleanup.ts";
import type { FolderFeed } from "./folder-feed.ts";
import type { createOrganiser } from "./organise.ts";

export interface ImportsRoutesDeps {
  library: Library;
  organiser: ReturnType<typeof createOrganiser>;
  cleanup: ReturnType<typeof createCleanup>;
  feed: FolderFeed;
}

export function importsHandlers({
  library,
  organiser,
  cleanup,
  feed,
}: ImportsRoutesDeps): Handler[] {
  return [
    handle(
      contract.deleteVersionFiles,
      async ({ params, query }) => {
        const version = library.detail(params.id).versions[params.resolution];
        if (!version) throw notFound("no such Version");
        const deleted = await organiser.deleteFiles(
          params.id,
          version.id,
          { season: query.season, episodeIds: query.episode_ids },
          query.blocklist ?? false,
        );
        return {
          files: deleted.files.map((f) => ({
            path: f.path,
            size: f.size,
            release_name: f.releaseName,
            episode_ids: f.episodeIds,
            blocklisted: f.blocklisted,
          })),
          not_deleted: deleted.notDeleted.map((f) => ({
            path: f.path,
            episode_ids: f.episodeIds,
            reason: f.reason,
          })),
        };
      },
      ["title"],
    ),
    handle(contract.previewCleanup, ({ body }) => {
      const { id, categories } = cleanup.preview(body?.title_ids);
      return {
        preview_id: id,
        categories: categories.map((c) => ({
          key: c.key,
          default_ticked: c.defaultTicked,
          count: c.files.length,
          size: c.size,
          files: c.files.map((f) => ({
            path: f.path,
            size: f.size,
            title_id: f.titleId,
          })),
        })),
      };
    }),
    handle(contract.runCleanup, ({ body }) =>
      cleanup.run(body.preview_id, body.categories, body.exclude),
    ),
    handle(contract.listFolderChanges, ({ query }) =>
      feed.changes(query.marker, query.limit),
    ),
  ];
}
