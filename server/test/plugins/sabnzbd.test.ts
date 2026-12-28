import { describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { sabnzbd } from "../../src/plugins/adapters/sabnzbd.ts";
import { removeFolder } from "../../src/plugins/adapters/sabnzbd-folder.ts";
import type { Connection } from "../../src/plugins/plugin.ts";
import { deadUrl, serve, tempDir } from "../fakes.ts";

const key = "0123456789abcdef0123456789abcdef";
const fixture = (name: string) =>
  Bun.file(`${import.meta.dir}/testdata/sabnzbd/${name}`);

interface Call {
  method: string;
  query: Record<string, string>;
  file: { name: string; text: string } | null;
}
let calls: Call[] = [];
let answers: Record<string, () => Response> = {};

const files: Record<string, string> = {
  version: "version.json",
  get_config: "get_config.json",
  addfile: "addfile.json",
  queue: "queue.json",
  history: "history.json",
};
const url = serve(async (request, at) => {
  const query = Object.fromEntries(at.searchParams);
  const file =
    request.method === "POST"
      ? ((await request.formData()).get("name") as File)
      : null;
  calls.push({
    method: request.method,
    query,
    file: file && { name: file.name, text: await file.text() },
  });
  if (at.pathname !== "/sab/api") return new Response("", { status: 404 });
  const { mode, apikey, name } = query;
  if (apikey !== key && mode !== "version")
    return new Response(fixture("auth_error.json"));
  if (answers[mode!]) return answers[mode!]!();
  return new Response(
    fixture(name === "delete" ? "delete.json" : files[mode!]!),
  );
});
const serving = (next: typeof answers = {}) => {
  answers = next;
  calls = [];
};
const conn = (extra: Record<string, unknown> = {}): Connection => ({
  id: 1,
  config: { url: `${url}/sab/`, api_key: key, ...extra },
});

test("maps the queue and history", async () => {
  serving();
  const items = await sabnzbd.list(conn(), "movies");
  expect(items).toHaveLength(10);
  const got = Object.fromEntries(
    items.map((i) => [i.clientId.replace("SABnzbd_nzo_", ""), i]),
  );
  expect(
    Object.fromEntries(
      Object.entries(got).map(([id, i]) => [
        id,
        `${i.phase} ${i.failure ?? ""}`.trim(),
      ]),
    ),
  ).toMatchObject({
    dl1: "downloading",
    q1: "queued",
    p1: "paused",
    pr1: "queued",
    enc1: "failed encrypted",
    done1: "completed",
    post1: "post_processing",
    fail1: "failed failed",
    disk1: "failed other",
    enc2: "failed encrypted",
  });
  expect(got.dl1).toMatchObject({
    bytesTotal: 20480 * 2 ** 20,
    bytesLeft: Math.trunc(5120.5 * 2 ** 20),
    etaMs: 3_723_000,
    bytesPerSecond: 28 * 2 ** 20 + 512,
  });
  expect([got.q1!.bytesPerSecond, got.p1!.bytesPerSecond]).toEqual([0, 0]);
  expect(got.enc1!.name).toBe("Locked.Movie.2021.1080p-GRP");
  expect(got.done1).toMatchObject({
    outputPath: "/data/usenet/complete/movies/Movie.2023.1080p.WEB-DL-GRP",
    canRemove: true,
  });
  expect(got.fail1!.message).toBe(
    "Repairing failed, not enough repair blocks (12 short)",
  );
  expect(calls[0]!.query).toEqual({
    mode: "queue",
    category: "movies",
    start: "0",
    limit: "0",
    output: "json",
    apikey: key,
  });
  expect(await sabnzbd.list(conn(), "")).toHaveLength(12);
});

test("adds the NZB at priority -100, named after the release", async () => {
  serving();
  const id = await sabnzbd.add(conn(), {
    nzb: new TextEncoder().encode("<nzb/>"),
    filename: "Movie: The Sequel (2024) 1080p/WEB",
    category: "movies",
  });
  expect(id).toBe("SABnzbd_nzo_abc123");
  expect(calls.at(-1)).toMatchObject({
    method: "POST",
    query: { mode: "addfile", cat: "movies", priority: "-100" },
    file: { name: "Movie The Sequel (2024) 1080p WEB.nzb", text: "<nzb/>" },
  });
});

test("says when an NZB is empty or refused", async () => {
  serving({ addfile: () => Response.json({ status: true, nzo_ids: [] }) });
  await expect(
    sabnzbd.add(conn(), { nzb: new Uint8Array(), filename: "x", category: "" }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    sabnzbd.add(conn(), {
      nzb: new Uint8Array([1]),
      filename: "x",
      category: "",
    }),
  ).rejects.toMatchObject({ code: "invalid" });
});

test("tests with the key and lists the categories", async () => {
  serving();
  expect(await sabnzbd.test(conn())).toMatchObject({
    version: expect.any(String),
  });
  const options = await sabnzbd.listOptions!(conn(), "movie_category");
  expect(options.map((o) => o.value)).toContain("movies");
  await expect(sabnzbd.listOptions!(conn(), "url")).rejects.toMatchObject({
    code: "invalid",
  });
});

test("reads the status", async () => {
  serving({
    queue: () =>
      Response.json({
        queue: {
          slots: [
            { status: "Downloading" },
            { status: "Paused" },
            { status: "Queued" },
          ],
          kbpersec: "10",
          diskspace1_norm: "1.5 T",
          diskspace1: "12",
        },
      }),
  });
  expect(await sabnzbd.status!(conn())).toMatchObject({
    downloading: 1,
    queued: 2,
    freeBytes: 1.5 * 2 ** 40,
    bytesPerSecond: 10_240,
  });
  serving({ queue: () => Response.json({ queue: { diskspace1: "2" } }) });
  expect((await sabnzbd.status!(conn())).freeBytes).toBe(2 * 2 ** 30);
});

describe("failures", () => {
  test("a bad key is auth, and does not leak", async () => {
    serving();
    const error = await sabnzbd
      .test(conn({ api_key: "wrong-secret" }))
      .catch((e) => e);
    expect(error).toMatchObject({ code: "auth" });
    expect(error.message).not.toContain("wrong-secret");
  });

  // Both fixtures are bodies of a real SABnzbd 5.1.3's HTTP 403.
  test("a refused hostname is not a bad key", async () => {
    serving({
      version: () =>
        new Response(fixture("hostname_refused.txt"), { status: 403 }),
    });
    await expect(sabnzbd.test(conn())).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("host_whitelist"),
    });
    serving({
      version: () =>
        new Response(fixture("key_incorrect.txt"), { status: 403 }),
    });
    await expect(sabnzbd.test(conn())).rejects.toMatchObject({ code: "auth" });
  });

  test.each([
    ["500", () => new Response("", { status: 500 }), "unavailable"],
    ["a web page", () => new Response("<html></html>"), "unavailable"],
    [
      "its own error",
      () => Response.json({ status: false, error: "disk on fire" }),
      "unavailable",
    ],
    ["a text error", () => new Response("error: API Key Incorrect"), "auth"],
  ])("%s", async (_, answer, code) => {
    serving({ version: answer });
    await expect(sabnzbd.test(conn())).rejects.toMatchObject({ code });
  });

  test("unreachable, a bad URL and an abort", async () => {
    await expect(sabnzbd.test(conn({ url: deadUrl() }))).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(sabnzbd.test(conn({ url: "sab:8080" }))).rejects.toMatchObject(
      { code: "invalid" },
    );
    await expect(
      sabnzbd.test(conn(), AbortSignal.abort()),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

function file(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "x");
  return path;
}

describe("removing", () => {
  const slot = (status: string, storage: string, complete: string) =>
    serving({
      get_config: () =>
        Response.json({ config: { misc: { complete_dir: complete } } }),
      history: () =>
        calls.at(-1)!.query.name === "delete"
          ? new Response(fixture("delete.json"))
          : Response.json({
              history: {
                slots: [
                  {
                    nzo_id: "job1",
                    name: "Job",
                    category: "movies",
                    status,
                    storage,
                  },
                ],
              },
            }),
    });
  const deletes = () =>
    calls
      .filter((c) => c.query.name === "delete")
      .map((c) => [c.query.mode, c.query.value, c.query.del_files]);

  test("takes the job out of queue and history", async () => {
    for (const data of [true, false]) {
      serving();
      expect(await sabnzbd.remove(conn(), "gone", data)).toBeNull();
      expect(deletes()).toEqual([
        ["queue", "gone", data ? "1" : "0"],
        ["history", "gone", data ? "1" : "0"],
      ]);
    }
  });

  test("deletes a completed job’s folder only with its data", async () => {
    const root = realpathSync(tempDir());
    const job = join(root, "complete", "movies", "Job");
    const video = file(join(job, "a.mkv"));
    slot("Completed", job, join(root, "complete"));
    await sabnzbd.remove(conn(), "job1", false);
    expect(existsSync(video)).toBe(true);
    expect(
      await sabnzbd.remove(
        { ...conn(), keep: [join(root, "media")] },
        "job1",
        true,
      ),
    ).toBeNull();
    expect([existsSync(job), existsSync(join(root, "complete"))]).toEqual([
      false,
      true,
    ]);
    expect(await sabnzbd.remove(conn(), "job1", true)).toBeNull(); // already gone
  });

  test("leaves a failed job’s folder to del_files", async () => {
    const root = realpathSync(tempDir());
    const video = file(join(root, "complete", "Job", "a.mkv"));
    slot("Failed", dirname(video), join(root, "complete"));
    expect(await sabnzbd.remove(conn(), "job1", true)).toBeNull();
    expect(existsSync(video)).toBe(true);
  });

  test("says which folder it left", async () => {
    const root = realpathSync(tempDir());
    const video = file(join(root, "elsewhere", "a.mkv"));
    slot("Completed", dirname(video), join(root, "complete"));
    expect(await sabnzbd.remove(conn(), "job1", true)).toEqual({
      path: dirname(video),
      reason: "it is outside SABnzbd's complete directory",
    });
    expect(existsSync(video)).toBe(true);
  });

  test("never leaves the complete directory, follows a link or touches the Library", async () => {
    const root = realpathSync(tempDir());
    const complete = join(root, "complete");
    const library = join(complete, "library");
    const movie = file(join(library, "Movie", "a.mkv"));
    const outside = file(join(root, "outside", "b.mkv"));
    symlinkSync(join(root, "outside"), join(complete, "link"));
    mkdirSync(join(complete, "through"));
    symlinkSync(join(root, "outside"), join(complete, "through", "out"));

    const left = async (storage: string, dir = complete, keep = [library]) =>
      expect(await removeFolder(storage, dir, keep)).toBeString();
    await left("");
    await left(join(complete, "x"), "");
    await left("relative/path");
    await left(`${complete}/sub/../../outside`);
    await left(complete);
    await left(dirname(outside));
    await left(join(complete, "link"));
    await left(join(complete, "through", "out"));
    await left(library); // a keep path itself
    await left(dirname(movie)); // inside one
    await left(join(complete, "through"), complete, [
      join(complete, "through", "deep"),
    ]); // above one
    await left(join(complete, "through"), complete, [root]); // the download directory is in the Library
    await left(join(complete, "x"), join(root, "unmounted"));
    await left(join(root, "unmounted", "x"), join(root, "unmounted"));
    expect([existsSync(movie), existsSync(outside)]).toEqual([true, true]);

    // Links inside a folder go; what they point at stays.
    expect(
      await removeFolder(join(complete, "through"), complete, [library]),
    ).toBeNull();
    expect([
      existsSync(join(complete, "through")),
      existsSync(outside),
    ]).toEqual([false, true]);
  });
});
