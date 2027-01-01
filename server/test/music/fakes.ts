/** A SABnzbd and an indexer as far as grabbing an album needs them. */
import { serve } from "../fakes.ts";

export interface Job {
  id: string;
  category: string;
  name: string;
  status: string;
  message?: string;
  /** Where its files are. */
  storage?: string;
}

/** SABnzbd as far as a Grab needs it. A job of a category it does not know goes to the default one, as there. */
export function sabnzbd() {
  const sab = {
    categories: ["movies", "tv", "music"],
    jobs: [] as Job[],
    listed: [] as string[],
    down: false,
    /** Waited for once a job is in, before its id is answered. */
    added: async () => {},
    /** Waited for before a job is deleted. */
    deleting: async () => {},
    /** Waited for before the jobs are listed. */
    listing: async () => {},
    /** Waited for before its settings are answered. */
    configured: async () => {},
    completeDir: "/nowhere",
    url: "",
  };
  let count = 0;
  sab.url = serve(async (request, { searchParams: query }) => {
    if (sab.down) return new Response("", { status: 503 });
    const mode = query.get("mode");
    const done = (j: Job) => ["Completed", "Failed"].includes(j.status);
    if (mode === "version") return Response.json({ version: "4.5.0" });
    if (mode === "get_config") {
      await sab.configured();
      return Response.json({
        config: {
          misc: { complete_dir: sab.completeDir },
          categories: ["*", ...sab.categories].map((name) => ({ name })),
        },
      });
    }
    if (mode === "addfile") {
      const file = (await request.formData()).get("name") as File;
      const wanted = query.get("cat")!;
      const id = `job-${++count}`;
      sab.jobs.push({
        id,
        category: sab.categories.includes(wanted) ? wanted : "*",
        name: file.name,
        status: "Downloading",
      });
      await sab.added();
      return Response.json({ status: true, nzo_ids: [id] });
    }
    if (query.get("name") === "delete") {
      await sab.deleting();
      // Each of its two lists deletes its own.
      sab.jobs = sab.jobs.filter(
        (j) => j.id !== query.get("value") || done(j) !== (mode === "history"),
      );
      return Response.json({ status: true });
    }
    await sab.listing();
    const category = query.get("category");
    if (category && mode === "queue") sab.listed.push(category);
    const jobs = sab.jobs.filter((j) => !category || j.category === category);
    return Response.json(
      mode === "queue"
        ? {
            queue: {
              slots: jobs
                .filter((j) => !done(j))
                .map((j) => ({
                  nzo_id: j.id,
                  filename: j.name,
                  cat: j.category,
                  status: j.status,
                  mb: "400",
                  mbleft: "100",
                  timeleft: "0:01:00",
                })),
            },
          }
        : {
            history: {
              slots: jobs.filter(done).map((j) => ({
                nzo_id: j.id,
                name: j.name,
                category: j.category,
                status: j.status,
                fail_message: j.message ?? "",
                storage: j.storage ?? "",
                bytes: 1,
              })),
            },
          },
    );
  });
  return sab;
}

export const flac = "The Examples-Paper Boats-CD-FLAC-2004-GRP";
export const mp3 = "The Examples-Paper Boats-CD-MP3-320-2004-GRP";

/** An indexer with two Releases of the album. `gone` are the names it has no NZB of. */
export function newznab() {
  const indexer = {
    gone: false,
    fetched: 0,
    url: "",
    /** Answers every search with HTTP 500. */
    broken: false,
    searched: 0,
    /** Waited for before a search is answered. */
    searching: async () => {},
    offers: [
      { name: flac, size: 400_000_000, category: 3040 },
      { name: mp3, size: 400_000_000, category: 3010 },
    ],
    /** Waited for before an NZB is answered. */
    fetching: async () => {},
  };
  indexer.url = serve(async (request, { pathname, searchParams: query }) => {
    if (pathname.startsWith("/nzb")) {
      indexer.fetched++;
      await indexer.fetching();
      return indexer.gone
        ? new Response("", { status: 404 })
        : new Response('<?xml version="1.0"?><nzb></nzb>');
    }
    if (query.get("t") === "caps")
      return new Response(
        '<caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/></searching></caps>',
      );
    indexer.searched++;
    await indexer.searching();
    if (indexer.broken) return new Response("", { status: 500 });
    const origin = new URL(request.url).origin;
    return new Response(
      `<rss><channel>${indexer.offers
        .map(
          ({ name, size, category }, i) =>
            `<item><title>${name}</title><guid>${name}</guid><pubDate>Thu, 01 May 2025 10:00:00 +0000</pubDate><enclosure url="${origin}/nzb/${i}" length="${size}"/><attr name="category" value="${category}"/></item>`,
        )
        .join("")}</channel></rss>`,
    );
  });
  return indexer;
}
