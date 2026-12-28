// scan_source.v1: polls Kestrel's folder-change feed and hands Silo Autoscan
// the Title folders that changed. Silo keeps the marker and sends the
// connection on every poll. It stores an error's text on the source, so the
// errors are written for the operator.
import type { ServiceImpl } from "@connectrpc/connect";
import { listFolderChanges } from "../../server/src/api/contract/imports.ts";
import type { Reply } from "../../server/src/api/contract/route.ts";
import { rootFolders } from "../../server/src/api/contract/settings.ts";
import { getSystem } from "../../server/src/api/contract/system.ts";
import {
  ScanSourceChangeScope,
  type ScanSource,
} from "./gen/silo/plugin/v1/scan_source_pb.ts";
import { errorText, Kestrel, KestrelError } from "./kestrel.ts";

/**
 * Pages one poll reads while Kestrel says there is more. The rest waits for the
 * next poll, which starts at the marker this one returns.
 */
const maxPollPages = 10;
/** All the HTTP time of one poll, well below the five minutes Silo gives it. */
const pollTimeout = 90_000;
const pageLimit = 1000;

type Kind = Reply<typeof listFolderChanges>["changes"][number]["kind"];

async function explain(
  kestrel: Kestrel,
  deadline: AbortSignal,
  error: unknown,
): Promise<Error> {
  if (error instanceof KestrelError) {
    if (error.status === 401)
      return new Error(
        "the Kestrel server rejected the API key (HTTP 401); check the API key on the bound connection",
      );
    if (error.status === 404) {
      const version = await kestrel.call(getSystem).then(
        ({ data }) => data.version,
        () => "",
      );
      const who = version
        ? `the Kestrel server (version ${version})`
        : "the Kestrel server";
      return new Error(
        `${who} has no folder-change feed (HTTP 404); update Kestrel to the release matching this plugin`,
      );
    }
    return new Error(
      `the Kestrel server could not list its folder changes: ${error.message}`,
    );
  }
  if (deadline.aborted)
    return new Error("the Kestrel server did not answer in time");
  return new Error(`could not reach Kestrel: ${errorText(error)}`);
}

/**
 * Answers a marker Kestrel can no longer answer: it has no list of what
 * changed, so every Root folder is reported with a trailing slash, which makes
 * Silo scan the directory itself, a full library scan when it is a library
 * root.
 */
async function rescanRoots(kestrel: Kestrel, nextMarker: string) {
  const { data } = await kestrel.call(rootFolders.get);
  const paths = new Set(
    [...data.movies, ...data.series]
      .filter((p) => p.trim())
      .map((p) => `${p.replace(/\/+$/, "")}/`),
  );
  return {
    nextMarker,
    changes: [...paths].map((sourcePath) => ({
      sourcePath,
      scope: ScanSourceChangeScope.AUTO,
    })),
  };
}

export const scanSource: ServiceImpl<typeof ScanSource> = {
  async pollChanges({ connection, marker }, { signal }) {
    if (!connection?.baseUrl.trim() || !connection.apiKey)
      throw new Error(
        "no Kestrel connection is bound to this source; bind the Kestrel connection (base URL and API key) in the source's settings",
      );
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(pollTimeout),
    ]);
    let kestrel: Kestrel;
    try {
      kestrel = new Kestrel(connection, deadline);
    } catch (error) {
      throw new Error(
        `the Kestrel connection is not usable: ${errorText(error)}`,
        { cause: error },
      );
    }

    // One per path, in first-seen order, the last kind winning.
    const changed = new Map<string, Kind>();
    let next = marker;
    for (let page = 1; page <= maxPollPages; page++) {
      let data: Reply<typeof listFolderChanges>;
      try {
        ({ data } = await kestrel.call(listFolderChanges, {
          query: { marker: next, limit: pageLimit },
        }));
      } catch (error) {
        // Pages already read are good and `next` is the position after them:
        // return those and let the next poll carry on.
        if (page > 1) break;
        throw await explain(kestrel, deadline, error);
      }
      if (!data.next_marker)
        throw new Error(
          "the Kestrel server answered an empty marker for its folder changes; update Kestrel and the plugin to matching releases",
        );
      if (data.expired) {
        try {
          return await rescanRoots(kestrel, data.next_marker);
        } catch (error) {
          throw await explain(kestrel, deadline, error);
        }
      }
      for (const { path, kind } of data.changes) {
        const folder = path.replace(/\/+$/, "");
        if (folder) changed.set(folder, kind);
      }
      next = data.next_marker;
      if (!data.more) break;
    }
    return {
      nextMarker: next,
      // A folder that exists is scanned as a subtree. A deleted one is left to
      // Silo's AUTO, which scans its parent: scanning a directory that is gone
      // leaves its items alone, and the parent's scan marks them missing.
      changes: [...changed].map(([sourcePath, kind]) => ({
        sourcePath,
        scope:
          kind === "deleted"
            ? ScanSourceChangeScope.AUTO
            : ScanSourceChangeScope.SUBTREE,
      })),
    };
  },
};
