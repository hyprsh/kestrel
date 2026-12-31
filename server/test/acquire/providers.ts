// A Newznab indexer and a SABnzbd on one port, enough for a search, a Grab and a cancel.
export function startProviders(releases: string[], port = 0) {
  const added: string[] = [];
  /** Runs before a search answers. */
  const hooks = { search: async (_request: Request): Promise<void> => {} };
  const queue = new Map<string, string>();
  const attr = (name: string, value: string | number) =>
    `<newznab:attr name="${name}" value="${value}"/>`;
  const feed = (url: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/"><channel><title>i</title>
<newznab:response offset="0" total="${releases.length}"/>
${releases
  .map(
    (
      name,
      i,
    ) => `<item><title>${name}</title><guid>${url}/details/${i}</guid><link>${url}/nzb/${i}</link><pubDate>Mon, 30 Jun 2025 09:00:00 +0000</pubDate>
<enclosure url="${url}/nzb/${i}" length="8000000000" type="application/x-nzb"/>${attr("category", 2040)}${attr("size", 8_000_000_000)}${attr("imdb", "1109624")}</item>`,
  )
  .join("\n")}
</channel></rss>`;
  const caps = `<?xml version="1.0"?><caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/>
<tv-search available="yes" supportedParams="q,tvdbid,season,ep"/><movie-search available="yes" supportedParams="q,imdbid"/></searching>
<categories><category id="2000" name="Movies"/><category id="5000" name="TV"/></categories></caps>`;

  const server = Bun.serve({
    port,
    async fetch(request) {
      const at = new URL(request.url);
      const url = at.origin;
      if (at.pathname.startsWith("/nzb/")) return new Response("<nzb/>");
      if (at.pathname === "/api") {
        if (at.searchParams.get("t") === "caps") return new Response(caps);
        await hooks.search(request);
        return new Response(feed(url));
      }
      const { mode, name, value } = Object.fromEntries(at.searchParams);
      if (mode === "version") return Response.json({ version: "4.5.1" });
      if (mode === "get_config")
        return Response.json({
          config: {
            misc: { complete_dir: "/done" },
            categories: [{ name: "*" }, { name: "movies" }, { name: "tv" }],
            sorters: [],
          },
        });
      if (mode === "addfile") {
        const file = (await request.formData()).get("name") as File;
        const id = `SABnzbd_nzo_${added.length + 1}`;
        added.push(file.name.replace(/\.nzb$/, ""));
        queue.set(id, added.at(-1)!);
        return Response.json({ status: true, nzo_ids: [id] });
      }
      if (name === "delete") {
        queue.delete(value!);
        return Response.json({ status: true, nzo_ids: [value] });
      }
      if (mode === "history") return Response.json({ history: { slots: [] } });
      const slots = [...queue].map(([nzo_id, filename]) => ({
        nzo_id,
        filename,
        cat: "movies",
        status: "Downloading",
        mb: "8000",
        mbleft: "4000",
        timeleft: "0:10:00",
      }));
      return Response.json({
        queue: { paused: false, kbpersec: "1000", slots },
      });
    },
  });
  return {
    url: server.url.origin,
    added,
    hooks,
    stop: () => server.stop(true),
  };
}
