// What happened to one Grab: its own row and events, the Blocklist and whether what it was for is still Wanted.
import type { getGrabSteps } from "../api/contract/acquire.ts";
import type { Reply } from "../api/contract/route.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import type { Verdict } from "../scoring/evaluate.ts";
import type { ParsedRelease } from "../release/types.ts";

interface Row {
  id: number;
  title_id: number | null;
  version_id: number | null;
  state: string;
  parsed: string;
  verdict: string;
  covers_wanted: number | null;
  replaces_files: number | null;
  score_delta: number | null;
  import_replaced: number | null;
  download_started_at: number | null;
  download_done_at: number | null;
  created_at: number;
  updated_at: number;
}

type Steps = Reply<typeof getGrabSteps>;

const at = (ms: number | null) => (ms === null ? null : iso(ms));

export function grabSteps(
  { db }: Store,
  id: number,
  stillWanted: (titleId: number, versionId: number, grabId: number) => boolean,
): Steps | undefined {
  const g = db.query<Row, [number]>("SELECT * FROM grabs WHERE id = ?").get(id);
  if (!g) return undefined;
  const events = db
    .query<{ kind: string; data: string | null }, [number]>(
      "SELECT kind, data FROM events WHERE grab_id = ? AND kind IN ('grab', 'import', 'import_episode') ORDER BY id",
    )
    .all(id)
    .map((e) => ({ kind: e.kind, data: e.data ? JSON.parse(e.data) : {} }));
  const written = events
    .filter(
      (e) =>
        e.kind === "import_episode" &&
        e.data.status === "imported" &&
        e.data.path,
    )
    .map((e) => ({
      episode: `S${String(e.data.season).padStart(2, "0")}E${String(e.data.episode).padStart(2, "0")}`,
      path: e.data.path as string,
    }));
  // A Series Import records the episodes it wrote; the Grab's own event then only repeats their paths.
  const files = written.length
    ? written
    : events
        .filter((e) => e.kind === "import")
        .flatMap((e) =>
          ((e.data.paths ?? [e.data.path]) as string[]).map((path) => ({
            episode: null,
            path,
          })),
        );
  // A Grab of an Album has neither a parsed name nor Custom Formats.
  const parsed = JSON.parse(g.parsed) as Partial<ParsedRelease>;
  const blocked = db
    .query<{ id: number; created_at: number }, [number]>(
      "SELECT id, created_at FROM blocklist WHERE grab_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(id);
  return {
    grab_id: g.id,
    grabbed_at: iso(g.created_at),
    grabbed_by: events.find((e) => e.kind === "grab")?.data.by ?? null,
    download_started_at: at(g.download_started_at),
    download_finished_at: at(g.download_done_at),
    ended_at:
      g.state === "imported" || g.state === "failed" ? iso(g.updated_at) : null,
    files,
    formats: ((JSON.parse(g.verdict) as Partial<Verdict>).matched ?? []).map(
      ({ id, name, score }) => ({ id, name, score }),
    ),
    quality: parsed.quality?.quality.id ? parsed.quality.quality.name : null,
    video_codec: parsed.videoCodec || null,
    hdr: parsed.hdr || null,
    audio_codec: parsed.audioCodec || null,
    audio_channels: parsed.audioChannels || null,
    release_group: parsed.releaseGroup || null,
    blocklist_id: blocked?.id ?? null,
    blocklisted_at: at(blocked?.created_at ?? null),
    still_wanted:
      g.title_id !== null &&
      g.version_id !== null &&
      stillWanted(g.title_id, g.version_id, g.id),
    why:
      g.covers_wanted === null
        ? null
        : {
            covers_wanted: g.covers_wanted,
            replaces_files: g.replaces_files ?? 0,
            score_delta: g.score_delta ?? 0,
          },
    replaced: g.import_replaced,
  };
}
