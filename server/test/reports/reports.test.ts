import { describe, expect, test } from "bun:test";
import { createLibrary } from "../../src/library/service.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { createReports } from "../../src/reports/reports.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { bluray, movieRelease, startAcquire, web } from "../acquire/rig.ts";

const report = {
  source: "silo",
  source_ref: "r1",
  title: { kind: "movie" as const, tmdb_id: 116149 },
  target: "movie" as const,
  category: "audio",
  reporter: "Ada",
};

async function withFile() {
  const rig = await startAcquire();
  const title = await rig.add("movie", 116149);
  const version = title.versions.hd.id as number;
  const file = (name: string, score: number) =>
    rig.store.db.run(
      `INSERT INTO files (version_id, path, size, release_name, score, imported_at) VALUES (${version}, '/${name}.mkv', 1, '${name}', ${score}, 1)`,
    );
  const profiles = createProfiles({
    store: rig.store,
    history: rig.app.history,
    snapshot: embeddedSnapshot,
  });
  const reports = createReports({
    store: rig.store,
    library: createLibrary({
      store: rig.store,
      history: rig.app.history,
      profiles,
    }),
    acquire: rig.acquire,
  });
  return { ...rig, title, version, file, reports };
}

describe("reports", () => {
  test("the reported Release is blocklisted and a lower-scoring one replaces it", async () => {
    const { file, reports, fake, job, acquire, grabs, call, title } =
      await withFile();
    file(bluray, 100_000);
    fake.releases = [movieRelease(bluray), movieRelease(web)];
    const made = job(() => reports.submit(report));
    expect(made.created).toBe(true);
    expect(made.report.id).toBeGreaterThan(1_000_000_000);
    expect(made.report).toMatchObject({
      resolution: "hd",
      status: "open",
      note: `Blocklisted ${bluray}. Searching for another release.`,
    });
    expect(job(() => reports.submit(report)).created).toBe(false);
    await Bun.sleep(100);
    expect(grabs()).toMatchObject([{ release_name: web, is_upgrade: 1 }]);
    expect(job(() => reports.get(made.report.id)).note).toBe(
      `Grabbed ${web}. It replaces the reported file once it is imported.`,
    );
    expect(acquire.blocklist.list().map((b) => b.release_name)).toEqual([
      bluray,
    ]);
    expect(
      (await call("GET", `/titles/${title.id}`)).body.versions.hd.reports,
    ).toMatchObject([{ source_ref: "r1" }]);
  });

  test("a new file resolves it, and opening it again blocklists that one too", async () => {
    const { file, reports, job, acquire, store } = await withFile();
    file(bluray, 0);
    const { report: made } = job(() => reports.submit(report));
    store.db.run("DELETE FROM files");
    file(web, 0);
    expect(job(() => reports.get(made.id))).toMatchObject({
      status: "resolved",
      note: `Replaced with ${web}.`,
    });
    const reopened = job(() => reports.setStatus(made.id, "open"));
    expect(reopened.status).toBe("open");
    expect(reopened.note).toStartWith(`Reopened. Blocklisted ${web}.`);
    expect(job(() => reports.setStatus(made.id, "resolved")).note).toBe(
      "Closed. Kestrel stopped looking for another release.",
    );
    expect(acquire.blocklist.list()).toHaveLength(2);
  });

  test("what cannot be replaced is refused", async () => {
    const { reports, job, call } = await withFile();
    expect(() => job(() => reports.submit(report))).toThrow(
      "Kestrel holds no file for it.",
    );
    expect(() =>
      job(() =>
        reports.submit({ ...report, title: { kind: "movie", tmdb_id: 1 } }),
      ),
    ).toThrow("does not have this title");
    const series = await call("POST", "/reports", {
      ...report,
      title: { kind: "series", tmdb_id: 1396 },
      target: "series",
    });
    expect([series.status, series.body.code]).toEqual([
      422,
      "unsupported_target",
    ]);
  });

  test("an episode is named by its numbers", async () => {
    const { reports, job, add, store } = await withFile();
    const show = await add("series", 1396);
    const version = show.versions.hd.id;
    const episode = store.db
      .query<{ id: number }, []>(
        "SELECT id FROM episodes WHERE season = 1 AND number = 2",
      )
      .get()!.id;
    store.db.run(
      `INSERT INTO files (id, version_id, path, size, release_name, imported_at) VALUES (50, ${version}, '/e.mkv', 1, 'Show.S01E02', 1)`,
    );
    store.db.run(
      `INSERT INTO file_episodes (file_id, episode_id, version_id) VALUES (50, ${episode}, ${version})`,
    );
    const made = job(() =>
      reports.submit({
        ...report,
        source_ref: "r2",
        title: { kind: "series", tmdb_id: 1396 },
        target: "episode",
        season: 1,
        episode: 2,
      }),
    );
    expect(made.report).toMatchObject({
      target: "episode",
      season: 1,
      episode: 2,
    });
  });

  test("an older post of the same name on the Blocklist does not stand for the one reported", async () => {
    const { file, reports, job, acquire, store, version } = await withFile();
    store.db.run(
      `INSERT INTO grabs (id, version_id, title_id, release_name, release_guid, published_at, size, protocol, indexer_id, indexer_name, state, created_at, updated_at, score, parsed, verdict, client_instance_id, client_job_id)
       VALUES (1, ${version}, 1, '${bluray}', 'new', 1700000000000, 10, 'usenet', 1, 'i', 'imported', 1, 1, 0, '{}', '{}', 1, 'j')`,
    );
    file(bluray, 0);
    store.db.run("UPDATE files SET grab_id = 1");
    store.db.run(
      `INSERT INTO blocklist (release_name, indexer_id, guid, published_at, size, reason, created_at) VALUES ('${bluray}', 1, 'old', 1, 10, 'r', 1)`,
    );
    job(() => reports.submit(report));
    expect(acquire.blocklist.list()).toHaveLength(2);
  });
});
