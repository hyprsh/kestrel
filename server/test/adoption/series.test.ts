import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { files, write } from "../imports/harness.ts";
import { start } from "./harness.ts";

const folder = "Breaking Bad (2008) {tvdb-81189}";

test("a Series folder is adopted by episode, leaving what names none", async () => {
  const h = await start();
  h.episode("Breaking Bad (2008)/Season 1/Breaking.Bad.S01E01.1080p.mkv");
  h.episode("Breaking Bad (2008)/Season 1/Breaking.Bad.S01E02E03.1080p.mkv", {
    minutes: 90,
  });
  h.episode("Breaking Bad (2008)/Season 1/Breaking.Bad.S01E09.1080p.mkv");
  write(
    join(h.tv, "Breaking Bad (2008)/Season 1/Breaking.Bad.S01E01.1080p.de.srt"),
  );
  await h.scan();
  const row = await h.rowOf("Breaking Bad (2008)");
  expect(row).toMatchObject({
    kind: "series",
    status: "matched",
    match: { tmdb_id: 1396, tvdb_id: 81189, source: "name", folder },
  });
  expect(
    row.files.map((f: any) => [
      f.left,
      f.episodes.map((e: any) => e.number),
      f.profile_key,
    ]),
  ).toEqual([
    [null, [1], "hd-primary"],
    [null, [2, 3], "hd-primary"],
    ["unmatched", [], null],
  ]);
  expect((await h.commit("future")).result).toMatchObject({
    adopted: 1,
    failed: 0,
  });
  const made = files(join(h.tv, folder));
  expect(made.map((f) => f.split(" - ").slice(0, 2).join(" - "))).toEqual(
    expect.arrayContaining([
      "Season 01/Breaking Bad (2008) - S01E01",
      "Season 01/Breaking Bad (2008) - S01E02-E03",
    ]),
  );
  expect(made).toHaveLength(3);
  expect(files(join(h.tv, "Breaking Bad (2008)"))).toEqual([
    "Season 1/Breaking.Bad.S01E09.1080p.mkv",
  ]);
  const [title] = await h.titles();
  const detail = (await h.call("GET", `/titles/${title.id}`)).body;
  expect(detail.series_monitor).toBe("future");
  expect(detail.versions.hd.coverage.filled).toBe(3);

  // A second file for a held episode is offered unticked.
  h.episode(`${folder}/Season 01/Breaking.Bad.S01E01.720p.mkv`, {
    height: 720,
    width: 1280,
  });
  await h.scan();
  const again = await h.rowOf(folder);
  expect(again.match.title_id).toBe(title.id);
  expect(again.files).toMatchObject([{ action: "replace", ticked: false }]);
});

test("a Series TheTVDB does not have is skipped", async () => {
  const h = await start();
  h.episode("Orphan Show {tmdb-9001}/S01E01.mkv");
  await h.scan();
  expect(await h.rowOf("{tmdb-9001}")).toMatchObject({
    status: "skipped",
    skip_reason: "not_on_tvdb",
  });

  // Setting its TheTVDB id by hand and choosing it again matches the row.
  await h.call("PUT", "/lookup/series/9001/tvdb", { tvdb: "300001" });
  const { id } = await h.rowOf("{tmdb-9001}");
  const chosen = await h.call("PATCH", `/adoption/rows/${id}`, {
    tmdb_id: 9001,
  });
  expect(chosen.body).toMatchObject({
    status: "matched",
    match: { tvdb_id: 300001 },
  });
});

test("a Version with SD and HD episodes goes under Any, whatever the order", async () => {
  const h = await start();
  h.episode("Breaking Bad (2008)/Breaking.Bad.S01E01.1080p.mkv");
  h.episode("Breaking Bad (2008)/Breaking.Bad.S01E02.DVD.mkv", {
    width: 720,
    height: 576,
  });
  await h.scan();
  expect(
    (await h.rowOf("Breaking Bad (2008)")).files.map((f: any) => f.profile_key),
  ).toEqual(["any-primary", "any-primary"]);
  expect((await h.commit()).result).toMatchObject({ adopted: 1 });
  const [title] = await h.titles();
  expect(
    (await h.call("GET", `/titles/${title.id}`)).body.versions.hd,
  ).toMatchObject({ profile_key: "any-primary", coverage: { filled: 2 } });
});

test("an episode titled like a bonus clip is adopted", async () => {
  const h = await start();
  h.episode(
    "Breaking Bad (2008)/Season 1/Breaking Bad (2008) - S01E01 - The Interview [WEBDL-1080p].mkv",
  );
  h.episode(
    "Breaking Bad (2008)/Season 1/Breaking Bad (2008) - S01E01 - The Interview-trailer.mkv",
  );
  await h.scan();
  const row = await h.rowOf("Breaking Bad (2008)");
  expect(
    row.files.map((f: any) => f.episodes.map((e: any) => e.number)),
  ).toEqual([[1]]);
});

test("with 4K off, the HD files are adopted and the 4K file is left where it is", async () => {
  const h = await start();
  h.episode("Breaking Bad (2008)/Breaking.Bad.S01E01.1080p.mkv");
  const uhd = h.episode("Breaking Bad (2008)/Breaking.Bad.S01E02.2160p.mkv", {
    width: 3840,
    height: 2160,
  });
  expect(
    (
      await h.call("PATCH", "/settings/version-defaults", {
        movie: { uhd: null },
      })
    ).status,
  ).toBe(200);
  const profiles = (await h.call("GET", "/profiles")).body.items.filter(
    (p: any) => p.resolution === "uhd",
  );
  for (const p of profiles)
    expect(
      (await h.call("PATCH", `/profiles/${p.key}`, { enabled: false })).status,
    ).toBe(200);

  expect(await h.scan()).toMatchObject({
    summary: { matched: 1, skipped: 0, adopting: 1 },
  });
  const row = await h.rowOf("Breaking Bad (2008)");
  expect(
    row.files.map((f: any) => [f.resolution, f.left, f.profile_key]),
  ).toEqual([
    ["hd", null, "hd-primary"],
    ["uhd", "no_enabled_profile", null],
  ]);
  expect((await h.commit()).result).toMatchObject({ adopted: 1, failed: 0 });
  const [title] = await h.titles();
  expect(
    (await h.call("GET", `/titles/${title.id}`)).body.versions,
  ).toMatchObject({ hd: { coverage: { filled: 1 } }, uhd: null });
  expect(existsSync(uhd)).toBe(true);

  // Left where it is, so a later scan says why, and takes it once 4K is on.
  expect(await h.scan()).toMatchObject({ summary: { matched: 0, skipped: 1 } });
  expect(
    (await h.call("PATCH", `/profiles/${profiles[0].key}`, { enabled: true }))
      .status,
  ).toBe(200);
  await h.scan();
  expect((await h.commit()).result).toMatchObject({ adopted: 1 });
});
