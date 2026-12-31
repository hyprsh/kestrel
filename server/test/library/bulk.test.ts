import { expect, test } from "bun:test";
import { parse } from "../../src/release/index.ts";
import { startAcquire } from "../acquire/rig.ts";

async function start() {
  const it = await startAcquire();
  const movie = await it.add("movie", 116149);
  const series = await it.add("series", 1396);
  const bulk = (body: Record<string, unknown>, ids = [movie.id, series.id]) =>
    it.call("POST", "/titles/bulk", { title_ids: ids, ...body });
  const log = async (query = "") =>
    (await it.call("GET", `/events${query}`)).body.items as {
      kind: string;
      message: string;
      title_id: number | null;
      trigger: Record<string, unknown>;
      data: Record<string, unknown>;
    }[];
  return { ...it, movie, series, bulk, log };
}

test("a bulk change is one Log entry, and each Title's history still has its own", async () => {
  const { movie, series, bulk, log, call } = await start();
  const before = await log();
  const counts = async () =>
    (await call("GET", "/events/summary")).body.counts.find(
      (c: { kind: string }) => c.kind === "monitoring",
    )?.count;
  const events = async () =>
    (await call("GET", "/events/histogram?bucket=1d&days=1")).body.buckets.at(
      -1,
    ).events;
  const [had, drawn] = [(await counts()) ?? 0, await events()];
  await bulk({ action: "monitor", monitored: false });

  const now = await log();
  expect(now).toHaveLength(before.length + 1);
  expect(now[0]).toMatchObject({
    kind: "monitoring",
    message: "Turned monitoring off for 2 Titles: Paddington, Breaking Bad",
    title_id: null,
    trigger: { kind: "person", via: "bulkTitles" },
    data: {
      count: 2,
      titles: [
        { id: movie.id, name: "Paddington" },
        { id: series.id, name: "Breaking Bad" },
      ],
    },
  });
  expect(await counts()).toBe(had + 1);
  expect(await events()).toBe(drawn + 1);
  for (const { id } of [movie, series])
    expect((await log(`?title_id=${id}`))[0]).toMatchObject({
      kind: "monitoring",
      title_id: id,
      data: { bulk_part: true },
    });
});

test("the entry names what each action did, and the resolution filter finds it", async () => {
  const { bulk, log, movie } = await start();
  const last = async () => (await log())[0]!.message;
  const titles = "Paddington, Breaking Bad";
  await bulk({
    action: "add_version",
    resolution: "uhd",
    profile_key: "4k-primary",
  });
  const added = await last();
  expect(added).toMatch(/^Added a Version in 4K under .+ to 2 Titles: /);
  expect((await log("?resolution=uhd"))[0]!.message).toBe(added);
  expect(
    (await log("?exclude_resolution=uhd")).map((e) => e.message),
  ).not.toContain(added);
  await bulk({ action: "remove_version", resolution: "uhd" });
  expect(await last()).toBe(`Removed the 4K Version from 2 Titles: ${titles}`);
  // Nothing changed, nothing said.
  const size = (await log()).length;
  await bulk({ action: "remove_version", resolution: "uhd" });
  await bulk({ action: "monitor", monitored: true });
  expect(await log()).toHaveLength(size);
  // One Title's change is that Title's own entry.
  await bulk({ action: "monitor", monitored: false }, [movie.id]);
  expect((await log())[0]).toMatchObject({ title_id: movie.id });
  await bulk({ action: "remove", delete_files: true });
  expect(await last()).toBe(
    `Removed 2 Titles from the Library and deleted the files: ${titles}`,
  );
});

test("a Profile switch says how many files no longer fit", async () => {
  const { bulk, log, movie, store } = await start();
  // Its only audio is French, which neither Profile takes.
  const name = "Paddington.2014.1080p.BluRay.x264-GRP";
  store.db.run(
    "INSERT INTO files (version_id, path, size, release_name, parsed_release, probe, score, imported_at) VALUES (?, '/x.mkv', 1, ?, ?, ?, 5, 1)",
    [
      movie.versions.hd.id,
      name,
      JSON.stringify(parse(name, "movie")),
      JSON.stringify({
        size: 1,
        durationMs: 5_700_000,
        hasVideo: true,
        width: 1920,
        height: 1080,
        videoCodec: "h264",
        hdr: "",
        audio: [
          {
            codec: "eac3",
            channels: 6,
            profile: "",
            language: "fra",
            default: true,
          },
        ],
      }),
    ],
  );
  const before = await log();
  await bulk({
    action: "switch_profile",
    resolution: "hd",
    profile_key: "hd-original",
  });
  const now = await log();
  expect(now).toHaveLength(before.length + 1);
  expect(now[0]!.message).toBe(
    "Switched the HD Version of 2 Titles to HD Original; 1 file no longer fits: Paddington, Breaking Bad",
  );
  expect(
    (await log(`?title_id=${movie.id}`)).slice(0, 2).map((e) => e.kind),
  ).toEqual(expect.arrayContaining(["version_changed", "file_misfit"]));
});
