// A local server stands in for GitHub: tests never call it.
import { afterAll, expect, test } from "bun:test";
import { github } from "../../src/scoring/github.ts";

const tarball = await new Bun.Archive(
  {
    "Guides-abc/docs/json/radarr/cf/a.json": '{"a":1}',
    "Guides-abc/docs/json/sonarr/quality-profiles/web.json": "{}",
    "Guides-abc/docs/json/radarr/naming/n.json": "{}",
    "Guides-abc/docs/json/whisparr/cf/w.json": "{}",
    "Guides-abc/README.md": "no",
  },
  { compress: "gzip" },
).bytes();

const asked: string[] = [];
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    asked.push(url.pathname.replace("/repos/TRaSH-Guides/Guides", ""));
    if (url.pathname.endsWith("/commits/master"))
      return Response.json({
        sha: "abc",
        commit: { committer: { date: "2026-10-01T00:00:00Z" } },
      });
    if (url.pathname.endsWith("/tarball/abc")) return new Response(tarball);
    if (url.pathname.endsWith("/commits")) {
      expect([
        url.searchParams.get("path"),
        url.searchParams.get("since"),
      ]).toEqual(["docs/json", "2026-09-01T00:00:00Z"]);
      return Response.json([
        { sha: "abc", commit: { message: "new: thing\n\nbody" } },
        { sha: "old", commit: { message: "old" } },
      ]);
    }
    return new Response("", { status: 403 });
  },
});
afterAll(() => server.stop(true));

const source = github(server.url.origin);
const signal = new AbortController().signal;

test("keeps only the JSON Kestrel reads", async () => {
  const ref = await source.latest(signal);
  expect(ref).toEqual({ commit: "abc", committedAt: "2026-10-01T00:00:00Z" });
  expect(Object.keys(await source.download(ref, signal)).sort()).toEqual([
    "radarr/cf/a.json",
    "sonarr/quality-profiles/web.json",
  ]);
  expect(asked).toEqual(["/commits/master", "/tarball/abc"]);
});

test("the commits are the ones since the old one", async () => {
  expect(
    await source.commits(
      { commit: "old", committedAt: "2026-09-01T00:00:00Z" },
      "abc",
      signal,
    ),
  ).toEqual([{ sha: "abc", message: "new: thing" }]);
});

test("an error answer is an error", async () => {
  await expect(
    source.download({ commit: "gone", committedAt: "" }, signal),
  ).rejects.toThrow("403");
});
