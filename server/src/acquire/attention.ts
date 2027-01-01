// Needs attention's rows for Grabs: built from what is there now, so a row goes as soon as its cause does.
import type { attentionAction, attentionRow } from "../api/contract/health.ts";
import type { Infer } from "../api/contract/schema.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import { maxTries } from "../music/auto.ts";
import type { Music } from "../music/music.ts";
import type { Acquire } from "./acquire.ts";
import type { Tracked } from "./track.ts";

type Action = Infer<typeof attentionAction>;
type Row = Infer<typeof attentionRow>;

const action = (
  key: string,
  label: string,
  path: string,
  extra: Partial<Action> = {},
): Action => ({
  key,
  label,
  method: "POST",
  path,
  body: null,
  confirm: null,
  ...extra,
});
// Each time an Import stalled, with why.
const stalledLog = action(
  "log",
  "Show in the Log",
  "/log?q=kind:import_stalled",
  { method: "GET" },
);

/** "1 h 20 min", "20 min" or "under a minute". */
function durationWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "under a minute";
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`]
    .filter(Boolean)
    .join(" ");
}

/** The Albums Kestrel stopped searching for, as the Releases it picked were no good. */
export const albumRows = (music: Pick<Music, "auto">): Row[] =>
  music.auto.stopped().map(({ id, artist, title, since }) => ({
    id: `album-search-${id}`,
    severity: "warning",
    kind: "album_search_stopped",
    message: `Kestrel tried ${maxTries} Releases of ${title} by ${artist} and none fit`,
    since: iso(since),
    count: 1,
    subject: {
      title_id: null,
      version_id: null,
      grab_id: null,
      plugin_instance_id: null,
    },
    actions: [
      action("open", "Open", `/library/music/${id}`, { method: "GET" }),
      action("keep_searching", "Keep Searching", `/music/albums/${id}/search`),
    ],
  }));

export function grabRows(
  { db }: Store,
  acquire: Pick<Acquire, "active" | "stalled">,
  clientName: () => string | undefined,
  now: () => number = Date.now,
): Row[] {
  const subject = (g: Tracked) => ({
    title_id: g.title_id,
    version_id: g.version_id,
    grab_id: g.id,
    plugin_instance_id: null,
  });

  /** The Title and, for a Series, the episodes the Grab is for. */
  function about(g: Tracked): string {
    const title =
      db
        .query<{ title: string }, [number | null]>(
          "SELECT title FROM titles WHERE id = ?",
        )
        .get(g.title_id)?.title || g.release_name;
    const episodes = db
      .query<{ season: number; number: number }, [number]>(
        "SELECT e.season, e.number FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id WHERE ge.grab_id = ? ORDER BY e.season, e.number",
      )
      .all(g.id)
      .map(
        (e) =>
          `S${String(e.season).padStart(2, "0")}E${String(e.number).padStart(2, "0")}`,
      );
    return episodes.length ? `${title} ${episodes.join(", ")}` : title;
  }

  // One row per reason, so that twenty Imports stalled by a full disk are one row with "Retry all".
  const stalled = [
    ...Map.groupBy(acquire.stalled(), (g) => g.stalled_reason ?? ""),
  ].map(([reason, group]): Row => {
    const albums = group.filter((g) => g.album_id !== null).length;
    const again =
      albums === group.length
        ? "."
        : " and the Versions are searched for again.";
    const one = group.length === 1 ? group[0]! : null;
    const body = { reason };
    return {
      id: `stalled-${reason}`,
      severity: "warning",
      kind: "stalled_imports",
      message: one
        ? `Import of ${one.release_name} stalled · ${reason}`
        : `${group.length} Imports stalled · ${reason}`,
      since: iso(Math.min(...group.map((g) => g.stalled_since!))),
      count: group.length,
      subject: one
        ? subject(one)
        : {
            title_id: null,
            version_id: null,
            grab_id: null,
            plugin_instance_id: null,
          },
      actions: one
        ? [
            action("retry", "Retry now", `/grabs/${one.id}/retry-import`),
            action("discard", "Discard", `/grabs/${one.id}/discard`, {
              confirm:
                one.album_id === null
                  ? "Discard this Grab? Its downloaded files are deleted and the Version is searched for again."
                  : "Discard this Grab? Its downloaded files are deleted.",
            }),
            stalledLog,
          ]
        : [
            action("retry", "Retry all", "/stalled-imports/retry", { body }),
            action("discard", "Discard all", "/stalled-imports/discard", {
              body,
              confirm: `Discard ${group.length} Grabs? Their downloaded files are deleted${again}`,
            }),
            stalledLog,
          ],
    };
  });

  const stuck = acquire.active().flatMap(({ grab, stuck }): Row[] => {
    if (!stuck) return [];
    const why =
      stuck.reason === "paused"
        ? `Paused in ${clientName() ?? "the download client"}`
        : `No progress for ${durationWords(now() - stuck.since)}`;
    return [
      {
        id: `stuck-${grab.id}`,
        severity: "warning",
        kind: "stuck_download",
        message: `Download of ${about(grab)} is stuck · ${why}`,
        since: iso(stuck.since),
        count: 1,
        subject: subject(grab),
        actions: [
          // Another Release of an Album is picked on its page.
          ...(grab.album_id === null
            ? [
                action(
                  "search_again",
                  "Search Again",
                  `/grabs/${grab.id}/cancel`,
                  {
                    body: { blocklist: true },
                    confirm:
                      "Cancel this download and blocklist the Release? The Version is searched again for the next best Release.",
                  },
                ),
              ]
            : []),
          action("cancel", "Cancel download", `/grabs/${grab.id}/cancel`, {
            confirm:
              "Cancel this download? Its job and files leave the download client.",
          }),
        ],
      },
    ];
  });

  return [...stalled, ...stuck];
}
