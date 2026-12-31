import { expect, test } from "bun:test";
import { existsSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { files, write } from "../imports/harness.ts";
import { start } from "./harness.ts";

const folder = "Paddington (2014) {tmdb-116149}";

test("a scan plans tagged, name-matched, unclear and unreadable entries, and writes nothing", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/film.mkv");
  h.movie("Hamlet.1990.1080p.BluRay.x264-GRP.mkv", { minutes: 135 });
  h.movie("Gone {tmdb-4040}/film.mkv");
  h.movie("Hamlet/Hamlet.mkv", { minutes: 135 });
  write(join(h.movies, "Empty/notes.txt"));
  write(join(h.movies, "Parts/Film CD1.mkv"), "{}");
  write(join(h.movies, "Parts/Film CD2.mkv"), "{}");
  h.movie("Broken/Broken.mkv", { video: false });
  h.movie(".hidden/x.mkv");
  const before = files(h.movies);

  const plan = await h.scan();
  expect(plan).toMatchObject({
    state: "planned",
    error: null,
    monitor: "all",
    result: null,
    progress: { done: 7, total: 7, current: null },
  });
  const of = async (entry: string) => h.rowOf(entry);
  expect(await of(".x264-GRP.mkv")).toMatchObject({
    status: "matched",
    match: { tmdb_id: 90002, source: "name" },
  });
  // A tag TMDB does not know is the admin's to settle, not the end of the scan.
  expect(await of("{tmdb-4040}")).toMatchObject({
    status: "needs_choice",
    candidates: [],
  });
  expect(await of("Paddington {tmdb-116149}")).toMatchObject({
    status: "matched",
    ticked: true,
    match: {
      tmdb_id: 116149,
      source: "tag",
      title_id: null,
      has_poster: false,
      folder,
    },
  });
  expect((await of("Empty")).skip_reason).toBe("no_video");
  expect((await of("Parts")).skip_reason).toBe("invalid");
  expect((await of("Broken")).skip_reason).toBe("invalid");
  const hamlet = await of("Hamlet");
  expect(hamlet).toMatchObject({
    status: "needs_choice",
    ticked: false,
    match: null,
    files: [],
  });
  // The Runtime that fits the file decides which of the equal titles is suggested.
  expect(hamlet.candidates[0]).toMatchObject({
    tmdb_id: 90002,
    suggested: true,
  });
  expect(files(h.movies)).toEqual(before);
  expect(await h.titles()).toEqual([]);
});

test("a commit renames files with their subtitles and fills an HD and a UHD Version", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/Paddington.1080p.BluRay.x264-GRP.mkv");
  h.movie("Paddington {tmdb-116149}/Paddington.2160p.WEB-DL.mkv", {
    width: 3840,
    height: 2160,
  });
  write(
    join(
      h.movies,
      "Paddington {tmdb-116149}/Paddington.1080p.BluRay.x264-GRP.en.forced.srt",
    ),
  );
  await h.scan();
  const row = await h.rowOf("Paddington {tmdb-116149}");
  expect(
    row.files.map((f: any) => [
      f.resolution,
      f.profile_key,
      f.action,
      f.ticked,
    ]),
  ).toEqual([
    ["hd", "hd-primary", "create", true],
    ["uhd", "4k-primary", "create", true],
  ]);
  const plan = await h.commit();
  expect(plan).toMatchObject({
    state: "idle",
    result: { adopted: 1, failed: 0, outcomes: { adopted: 1 } },
  });
  const made = files(join(h.movies, folder));
  expect(made).toHaveLength(3);
  expect(made.filter((f) => f.startsWith(`${folder} - [`))).toHaveLength(3);
  expect(made.find((f) => f.endsWith(".srt"))).toContain(".eng.forced.srt");

  const [title] = await h.titles();
  expect(title).toMatchObject({
    monitored: true,
    versions: { hd: { state: "filled" }, uhd: { state: "filled" } },
  });
  expect(plan.result.title_ids).toEqual([title.id]);
  // No search on add: the files are the baseline, and the first Upgrade search waits.
  const states = h.store.db
    .query<any, []>(
      "SELECT next_upgrade_at - next_missing_at AS wait, fresh FROM search_state",
    )
    .all();
  expect(states).toEqual([
    { wait: 30 * 24 * 3_600_000, fresh: 0 },
    { wait: 30 * 24 * 3_600_000, fresh: 0 },
  ]);
  const events = (await h.call("GET", "/events?routine=true")).body.items.map(
    (e: any) => [e.kind, e.message],
  );
  expect(events).toContainEqual([
    "adoption",
    "Adopted Paddington (2014) in HD, 4K",
  ]);
  expect(events.map((e: any) => e[0])).toContain("adoption_scanned");
  expect((await h.rows("?outcome=adopted")).map((r) => r.outcome)).toEqual([
    "adopted",
  ]);
  expect(await h.rows()).toEqual([]);
  // Nothing is left to adopt.
  expect((await h.scan()).summary).toMatchObject({
    matched: 0,
    needs_choice: 0,
    skipped: 1,
  });
});

test("an SD file is filed under the Any Profile, and a file in the wrong language leaves the Version Wanted", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/sd.mkv", { width: 1024, height: 576 });
  await h.scan();
  expect((await h.rowOf("{tmdb-116149}")).files[0]).toMatchObject({
    resolution: "hd",
    profile_key: "any-primary",
  });
  await h.commit();
  expect((await h.titles())[0].versions.hd).toMatchObject({
    profile_key: "any-primary",
    state: "filled",
  });

  h.movie("Lost {tmdb-77}/lost.mkv", { languages: ["jpn"], minutes: 101 });
  h.movie("Other {tmdb-90001}/Other.1080p.mkv", {
    languages: ["jpn"],
    minutes: 242,
  });
  await h.scan();
  expect((await h.rowOf("{tmdb-90001}")).files[0]).toMatchObject({
    ticked: true,
    misfit: true,
  });
  await h.call("PATCH", `/adoption/rows/${(await h.rowOf("{tmdb-77}")).id}`, {
    ticked: false,
  });
  await h.commit();
  const hamlet = (await h.titles()).find((t) => t.title === "Hamlet");
  expect(hamlet.versions.hd.state).toBe("wanted");
});

test("duplicates go to the larger file, and two entries of one Movie do not both claim it", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/a.1080p.mkv");
  h.movie("Paddington {tmdb-116149}/b.1080p.mkv", { pad: 100 });
  const plan = await h.scan();
  expect(plan.summary).toMatchObject({ matched: 1, duplicate: 1 });
  const [row] = await h.rows("?filter=duplicate");
  expect(row.files.map((f: any) => f.left)).toEqual(["duplicate", null]);
  await h.commit();
  expect(
    existsSync(join(h.movies, "Paddington {tmdb-116149}/a.1080p.mkv")),
  ).toBe(true);
});

test("a tracked Title’s held file is replaced only when the admin ticks the new one", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/a.1080p.mkv");
  await h.scan();
  await h.commit();
  const held = join(h.movies, folder, files(join(h.movies, folder))[0]!);
  const better = h.movie(`${folder}/better.720p.mkv`, {
    height: 720,
    width: 1280,
  });
  await h.scan();
  const row = await h.rowOf(folder);
  expect(row).toMatchObject({
    match: { title_id: expect.any(Number), source: "tag" },
    files: [
      { action: "replace", ticked: false, held_score: expect.any(Number) },
    ],
  });
  expect(
    (
      await h.call("POST", "/adoption/rows/bulk", {
        action: "set_monitor",
        monitor: "none",
        row_ids: [row.id],
      })
    ).body.items[0],
  ).toMatchObject({ result: "left", reason: "tracked" });
  expect(
    (
      await h.call("PATCH", `/adoption/rows/${row.id}`, {
        files: [{ path: better, ticked: true }],
      })
    ).status,
  ).toBe(200);
  await h.commit();
  expect(existsSync(held)).toBe(false);
  expect(files(join(h.movies, folder))).toHaveLength(1);
  expect(await h.titles()).toHaveLength(1);
});

test("the plan is edited and committed against its revision, with the monitoring chosen", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/film.mkv");
  h.movie("Lost {tmdb-77}/film.mkv", { minutes: 101 });
  expect((await h.call("PATCH", "/adoption", { monitor: "none" })).status).toBe(
    404,
  );
  const first = await h.scan();
  const paddington = await h.rowOf("{tmdb-116149}");
  expect(
    (
      await h.call("POST", "/adoption/rows/bulk", {
        action: "untick",
        filter: "matched",
      })
    ).body.revision,
  ).toBe(first.revision + 1);
  const ticked = await h.call("POST", "/adoption/rows/bulk", {
    action: "tick",
    row_ids: [paddington.id, 999],
  });
  expect(ticked.body.items).toMatchObject([
    { row_id: 999, result: "left", reason: "no_such_row" },
    { row_id: paddington.id, result: "changed" },
  ]);
  for (const bad of [
    { action: "tick" },
    { action: "tick", row_ids: [1], filter: "all" },
    { action: "set_monitor", filter: "all" },
  ]) {
    expect((await h.call("POST", "/adoption/rows/bulk", bad)).status).toBe(422);
  }
  expect(
    (await h.call("POST", "/adoption/commit", { revision: first.revision }))
      .status,
  ).toBe(409);
  const plan = await h.commit("none");
  expect(plan).toMatchObject({
    monitor: "none",
    result: { adopted: 1, outcomes: { adopted: 1, unticked: 1 } },
  });
  expect(await h.titles()).toMatchObject([
    {
      title: "Paddington",
      monitored: false,
      versions: { hd: { state: "filled" } },
    },
  ]);
  expect((await h.call("DELETE", "/adoption")).status).toBe(204);
  expect((await h.call("GET", "/adoption")).body).toMatchObject({
    state: "idle",
    result: null,
  });
});

test("a needs-choice row is settled by hand or by its confident suggestion, or reopened after a commit", async () => {
  const h = await start();
  // A year off: confident, not certain.
  h.movie("Paddington (2015)/film.mkv");
  h.movie("Hamlet/Hamlet.mkv", { minutes: 135 });
  await h.scan();
  await h.commit();
  expect((await h.call("GET", "/adoption")).body.result.outcomes).toMatchObject(
    { not_chosen: 2 },
  );
  expect((await h.call("POST", "/adoption/retry")).status).toBe(409);
  expect((await h.call("POST", "/adoption/reopen")).status).toBe(200);

  const accepted = await h.call("POST", "/adoption/rows/bulk", {
    action: "accept_suggested",
    filter: "needs_choice",
  });
  expect(
    accepted.body.items.map((i: any) => [i.result, i.reason, i.status]).sort(),
  ).toEqual([
    ["changed", null, "matched"],
    ["left", "not_confident", "needs_choice"],
  ]);
  expect(await h.rowOf("Paddington (2015)")).toMatchObject({
    match: { tmdb_id: 116149, source: "chosen" },
  });
  const hamlet = await h.rowOf("Hamlet");
  expect(
    (await h.call("PATCH", `/adoption/rows/${hamlet.id}`, { tmdb_id: 12345 }))
      .status,
  ).toBe(422);
  const chosen = await h.call("PATCH", `/adoption/rows/${hamlet.id}`, {
    tmdb_id: 90002,
  });
  expect(chosen.body).toMatchObject({
    status: "matched",
    match: { tmdb_id: 90002, source: "chosen" },
  });
  expect((await h.commit()).result).toMatchObject({ adopted: 2, failed: 0 });
});

test("the subtitles of another cut are not taken for a video's", async () => {
  const h = await start();
  const dir = "Paddington {tmdb-116149}";
  const cut = h.movie(`${dir}/film.extended.mkv`);
  const film = h.movie(`${dir}/film.mkv`);
  const [own, other] = ["film.en.sup", "film.extended.en.sup"].map((name) =>
    write(join(h.movies, dir, name)),
  );
  await h.scan();
  const row = await h.rowOf(dir);
  expect(
    row.files.map((f: any) => [f.path, f.subtitles.map((s: any) => s.from)]),
  ).toEqual([
    [cut, [other]],
    [film, [own]],
  ]);
});

test("a row that cannot be written fails with its files back, and Try again plans it anew", async () => {
  const h = await start();
  const path = h.movie("Paddington {tmdb-116149}/film.mkv");
  write(join(h.movies, "Paddington {tmdb-116149}/film.en.srt"));
  await h.scan();
  h.store.db.run(
    "CREATE TRIGGER no_files BEFORE INSERT ON files BEGIN SELECT RAISE(ABORT, 'disk says no'); END",
  );
  expect((await h.commit()).result).toMatchObject({ adopted: 0, failed: 1 });
  expect(existsSync(path)).toBe(true);
  expect(await h.titles()).toEqual([]);
  expect((await h.rows("?outcome=failed"))[0].error).toContain("disk says no");
  h.store.db.run("DROP TRIGGER no_files");
  expect((await h.call("POST", "/adoption/retry")).status).toBe(202);
  // The last commit's result stays until the next commit.
  expect(await h.settled()).toMatchObject({
    state: "planned",
    summary: { matched: 1 },
    result: { failed: 1 },
  });
  expect((await h.commit()).result).toMatchObject({ adopted: 1 });
  expect(files(h.movies)).toHaveLength(2);
});

test("rows come in pages, and a Root folder that is not configured is refused", async () => {
  const h = await start();
  for (const name of ["A", "B", "C"]) write(join(h.movies, name, "notes.txt"));
  expect(
    (await h.call("POST", "/adoption/scan", { root_folders: ["/elsewhere"] }))
      .status,
  ).toBe(422);
  expect(
    (await h.call("POST", "/adoption/scan", { root_folders: [h.movies] }))
      .status,
  ).toBe(202);
  await h.settled();
  const page = (await h.call("GET", "/adoption/rows?limit=2")).body;
  expect(page).toMatchObject({ total: 3, counts: { skipped: 3 } });
  expect(
    (await h.call("GET", `/adoption/rows?limit=2&cursor=${page.next_cursor}`))
      .body,
  ).toMatchObject({ items: [{}], next_cursor: null });
  expect((await h.call("GET", "/adoption/rows?limit=0")).status).toBe(422);
});

test("a scan the metadata provider refuses ends idle and says why", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/film.mkv");
  await h.call("PATCH", "/settings/metadata", { tmdb_api_key: "wrong" });
  expect(await h.scan()).toMatchObject({
    state: "idle",
    error: expect.stringContaining("API key"),
  });
});

test("a replacement approved against one file does not delete another that has arrived since", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/a.1080p.mkv");
  await h.scan();
  await h.commit();
  const better = h.movie(`${folder}/better.720p.mkv`, {
    height: 720,
    width: 1280,
  });
  await h.scan();
  const row = await h.rowOf(folder);
  await h.call("PATCH", `/adoption/rows/${row.id}`, {
    files: [{ path: better, ticked: true }],
  });
  // As an Import would: the Version's file is another one by now.
  h.store.db.run("UPDATE files SET id = id + 100");
  expect((await h.commit()).result).toMatchObject({ failed: 1 });
  expect(files(join(h.movies, folder))).toHaveLength(2);
  expect((await h.rows("?outcome=failed"))[0].error).toContain(
    "changed since the scan",
  );
});

test("a dead link does not stop the scan, and nothing is retried while a plan is under review", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/film.mkv");
  h.movie("Hamlet/Hamlet.mkv", { minutes: 135 });
  symlinkSync("/nowhere", join(h.movies, "Paddington {tmdb-116149}/dead.mkv"));
  expect(await h.scan()).toMatchObject({
    state: "planned",
    summary: { matched: 1, needs_choice: 1 },
  });
  await h.commit();
  await h.call("POST", "/adoption/reopen");
  expect((await h.call("POST", "/adoption/retry")).status).toBe(409);
  expect((await h.call("POST", "/adoption/reopen")).status).toBe(409);
});

test("a scan leaves alone what is held under another spelling", async () => {
  const h = await start();
  h.movie("Paddington {tmdb-116149}/film.mkv");
  await h.scan();
  await h.commit();
  // As a disk that ignores case has it: the recorded name opens the folder, the listing spells it differently.
  const recorded = join(h.movies, folder);
  const listed = join(h.movies, folder.toUpperCase());
  renameSync(recorded, listed);
  symlinkSync(listed, recorded);

  await h.scan();
  // Only the folder the file came out of is left to skip.
  expect((await h.rows()).map((r) => r.skip_reason)).toEqual(["no_video"]);
});
