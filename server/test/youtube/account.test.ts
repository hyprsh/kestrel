import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  createYoutubeAccount,
  readCookies,
} from "../../src/youtube/account.ts";
import { createYtDlp, YoutubeRefused } from "../../src/youtube/ytdlp.ts";
import { startApp, tempDir } from "../support.ts";

const cookie = (name: string, value: string, domain = ".youtube.com") =>
  `${domain}\tTRUE\t/\tTRUE\t4000000000\t${name}\t${value}`;
const login = [
  `#HttpOnly_${cookie("LOGIN_INFO", "secret-login")}`,
  cookie("SAPISID", "secret-sapisid"),
];
const exported = (...more: string[]) =>
  ["# Netscape HTTP Cookie File", "", ...login, ...more, ""].join("\r\n");

const memory = () => {
  const kept = new Map<string, unknown>();
  return {
    kept,
    get: <T>(key: string) => kept.get(key) as T | undefined,
    put: (key: string, value: unknown) => void kept.set(key, value),
  };
};
const ok = { ended: true, succeeded: true };

test("only YouTube's own cookies that still hold are kept", () => {
  const { any, cookies } = readCookies(
    exported(
      cookie("SID", "mail", ".google.com"),
      cookie("X", "x", "notyoutube.com"),
      cookie("X", "x", "youtube.com.example.com"),
      cookie("PREF", "a\\b", "www.youtube.com"),
      ".youtube.com\tTRUE\t/\tTRUE\t1000\tOLD\tx",
      ".youtube.com\tTRUE\t/\tTRUE\t0\tYSC\tsession",
      ".youtube.com\tTRUE\t/\tTRUE\tsoon\tBAD\tx",
    ),
    Date.now(),
  );
  expect(any).toBe(true);
  expect(cookies.map((c) => c.split("\t")[5])).toEqual([
    "LOGIN_INFO",
    "SAPISID",
    "PREF",
    "YSC",
  ]);
  // Python takes no file where the second field does not go with the domain.
  expect(cookies[2]).toStartWith("www.youtube.com\tFALSE\t");
  expect(cookies[0]).toStartWith(".youtube.com\tTRUE\t");
});

test("a run's file is private and gone afterwards, and its changes are kept", async () => {
  const documents = memory();
  const dir = join(tempDir(), "runs");
  mkdirSync(dir);
  writeFileSync(join(dir, "left.txt"), "secret");
  const account = createYoutubeAccount({ documents, dir });
  expect(existsSync(dir)).toBe(false);
  account.set(exported(cookie("A", "a1"), cookie("B", "b1")));

  const write =
    (...cookies: string[]) =>
    (file: string) => {
      writeFileSync(file, ["# x", ...login.slice(1), ...cookies].join("\n"));
    };
  const all = cookie("LOGIN_INFO", "secret-login");
  // Two at once: the one that ends last does not take back what the other changed.
  let first!: () => void;
  const gate = new Promise<void>((done) => (first = done));
  const slow = account.withFile(async (file) => {
    await gate;
    expect(Bun.file(file).size).toBeGreaterThan(0);
    write(all, cookie("A", "a1"), cookie("B", "b2"))(file);
    return ok;
  });
  await account.withFile(async (file) => {
    const { statSync } = await import("node:fs");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(readFileSync(file, "utf8")).toContain("secret-login");
    write(all, cookie("A", "a2"), cookie("B", "b1"))(file);
    return ok;
  });
  first();
  await slow;
  expect(readdirSync(dir)).toEqual([]);
  expect(account.status().state).toBe("accepted");
  const kept = JSON.stringify(documents.kept.get("youtube"));
  expect(kept).toContain("a2");
  expect(kept).toContain("b2");

  // Killed while it wrote: nothing is taken from the file.
  await account.withFile(async (file) => {
    writeFileSync(file, cookie("A", "a2"));
    return { ended: false, succeeded: false };
  });
  await expect(
    account.withFile(() => Promise.reject(new Error("stopped"))),
  ).rejects.toThrow("stopped");
  expect(readdirSync(dir)).toEqual([]);
  expect(JSON.stringify(documents.kept.get("youtube"))).toBe(kept);
});

test("a run that began with other cookies changes nothing", async () => {
  const documents = memory();
  const account = createYoutubeAccount({
    documents,
    dir: join(tempDir(), "runs"),
  });
  account.set(exported());
  await account.withFile(async (file) => {
    account.set(exported(cookie("NEW", "new")));
    writeFileSync(file, cookie("A", "late"));
    return ok;
  });
  expect(account.status().state).toBe("new");
  await account.withFile(async () => {
    account.set("");
    return ok;
  });
  expect(account.status().state).toBe("none");
  expect(JSON.stringify(documents.kept.get("youtube"))).not.toContain("secret");
});

/** A yt-dlp that refuses whoever has no cookies; `signedIn` is what it does with them, in `$file`. */
const program = (log: string, signedIn: string) =>
  `#!/bin/sh
echo "$*" >> ${log}
file=
while [ $# -gt 0 ]; do [ "$1" = --cookies ] && file=$2; shift; done
if [ -z "$file" ]; then echo "ERROR: [youtube] x: Sign in to confirm you’re not a bot" >&2; exit 1; fi
${signedIn}
`;
const answers = `echo '{"id":"a","channel_id":"UCx","title":"A"}'`;

test("the account is asked with only after a refusal, and for an hour", async () => {
  const dir = tempDir();
  const bin = join(dir, "yt-dlp");
  const log = join(dir, "log");
  const clock = { now: Date.now() };
  const account = createYoutubeAccount({
    documents: memory(),
    dir: join(dir, "runs"),
  });
  const ytdlp = createYtDlp(
    () => bin,
    account,
    () => clock.now,
  );
  const use = (signedIn: string) => {
    writeFileSync(bin, program(log, signedIn));
    chmodSync(bin, 0o755);
  };
  /** Which of the runs since the last look had cookies. */
  const runs = () => {
    const seen = readFileSync(log, "utf8").trim().split("\n");
    writeFileSync(log, "");
    return seen.map((line) => line.includes("--cookies"));
  };

  use(answers);
  await expect(ytdlp.video("a")).rejects.toThrow("Signing in to YouTube");
  expect(runs()).toEqual([false]);

  account.set(exported());
  await ytdlp.video("a");
  await ytdlp.video("a");
  expect(runs()).toEqual([false, true, true]);
  expect(account.status().state).toBe("accepted");
  clock.now += 61 * 60_000;
  await ytdlp.video("a");
  expect(runs()).toEqual([false, true]);

  // Refused with the account too: the next try begins without it.
  use(`echo "ERROR: HTTP Error 429: secret-login" >&2; exit 1`);
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const error = await ytdlp.video("a").catch((e) => e);
  expect(error).toBeInstanceOf(YoutubeRefused);
  expect(error.message).toContain("your YouTube account too");
  expect(JSON.stringify(warned.mock.calls)).toContain("***");
  expect(JSON.stringify(warned.mock.calls)).not.toContain("secret");
  expect(account.status().state).toBe("accepted");
  await ytdlp.video("a").catch(() => {});
  expect(runs()).toEqual([true, false, true]);

  // YouTube takes the login out of cookies it does not accept.
  use(
    `grep -v LOGIN_INFO "$file" > "$file.new"; cat "$file.new" > "$file"; rm "$file.new"; echo "ERROR: HTTP Error 429" >&2; exit 1`,
  );
  await expect(ytdlp.video("a")).rejects.toThrow("no longer accepts");
  expect(account.status()).toEqual({ state: "rejected", accepted_at: null });
  await ytdlp.video("a").catch(() => {});
  expect(runs()).toEqual([false, true, false]);
  warned.mockRestore();
});

test("what yt-dlp says of a run is clean of the cookies that run had", async () => {
  const dir = tempDir();
  const bin = join(dir, "yt-dlp");
  const account = createYoutubeAccount({
    documents: memory(),
    dir: join(dir, "runs"),
  });
  const ytdlp = createYtDlp(() => bin, account);
  const use = (signedIn: string) => {
    writeFileSync(bin, program(join(dir, "log"), signedIn));
    chmodSync(bin, 0o755);
  };
  const said = () =>
    ytdlp.video("a").then(
      () => "",
      (error) => String(error.message),
    );

  account.set(exported(cookie("S", "ab=c"), cookie("B", "long\\value")));
  use(
    `echo "ERROR: invalid Netscape format cookies file 'x': 'S\tab=c'" >&2; exit 1`,
  );
  expect(await said()).toStartWith("yt-dlp cannot read the YouTube cookies");
  use(`printf '%s\\n' 'ERROR: bad long\\\\value' >&2; exit 1`);
  expect(await said()).toBe("bad ***");

  // Removed while the run goes on.
  use(`sleep 0.5; echo "ERROR: bad secret-login" >&2; exit 1`);
  const late = said();
  await Bun.sleep(200);
  account.set("");
  expect(await late).toBe("bad ***");

  // Replaced while the run goes on: its refusal is not the new ones'.
  account.set(exported());
  use(
    `if grep -q NEW "$file"; then ${answers}; else sleep 0.5; echo "ERROR: HTTP Error 429" >&2; exit 1; fi`,
  );
  const answer = ytdlp.video("a");
  await Bun.sleep(200);
  account.set(exported(cookie("NEW", "new")));
  expect((await answer).videos).toEqual([{ id: "a", title: "A" }]);
});

let server: ReturnType<typeof startApp>;
beforeEach(() => {
  server = startApp();
});
afterEach(() => server.stop());

test("the cookies go in and never come out", async () => {
  const call = await server.admin();
  const log = join(server.dir, "log");
  mkdirSync(join(server.dir, "bin"));
  const own = join(server.dir, "bin", "yt-dlp");
  writeFileSync(
    own,
    program(log, `echo "ERROR: bad secret-sapisid" >&2; exit 1`),
  );
  chmodSync(own, 0o755);
  const printed = (["log", "warn", "error"] as const).map((level) =>
    spyOn(console, level).mockImplementation(() => {}),
  );

  const put = (cookies: string) =>
    call("PATCH", "/settings/youtube", { cookies });
  const answered = [
    await call("GET", "/settings/youtube"),
    await put("secret-login"),
    await put(JSON.stringify([{ name: "LOGIN_INFO", value: "secret-login" }])),
    await put(cookie("SID", "secret-google", ".google.com")),
    await put(cookie("PREF", "secret-pref")),
    await put(exported() + "x".repeat(1_000_001)),
    await put(exported(cookie("BIG", "x".repeat(70_000)))),
  ];
  expect(answered.map((a) => a.status)).toEqual([
    200, 422, 422, 422, 422, 422, 422,
  ]);
  expect(answered[0]!.body).toEqual({ state: "none", accepted_at: null });

  const saved = await put(exported());
  expect(saved.body).toEqual({ state: "new", accepted_at: null });
  answered.push(
    saved,
    await call("GET", "/youtube/lookup?url=https://youtu.be/aaaaaaaaaa1"),
    await call("GET", "/settings/youtube"),
    await call("GET", "/youtube/downloads"),
    await call("GET", "/events?routine=true"),
  );
  // It was asked with them, and said one of them.
  expect(readFileSync(log, "utf8")).toContain("--cookies");
  expect(JSON.stringify(answered)).toContain("bad ***");
  expect(JSON.stringify(answered)).toContain("youtube.cookies");
  for (const seen of [
    JSON.stringify(answered),
    readFileSync(log, "utf8"),
    JSON.stringify(printed.map((p) => p.mock.calls)),
  ])
    expect(seen).not.toContain("secret");

  expect((await put("")).body.state).toBe("none");
  expect(
    server.store.db.query("SELECT value FROM settings").values().join(),
  ).not.toContain("secret");
  for (const p of printed) p.mockRestore();
});

test("new cookies end the wait after a refusal", async () => {
  const call = await server.admin();
  mkdirSync(join(server.dir, "bin"));
  mkdirSync(join(server.dir, "media", "tv"), { recursive: true });
  const own = join(server.dir, "bin", "yt-dlp");
  writeFileSync(own, program(join(server.dir, "log"), answers));
  chmodSync(own, 0o755);
  const next = async () =>
    (await call("GET", "/youtube/downloads")).body.downloads[0].next_try_at;
  await call("POST", "/youtube/downloads", {
    url: "https://youtu.be/aaaaaaaaaa1",
  });
  await server.app.jobs.pass("youtube");
  expect(await next()).not.toBeNull();
  await call("PATCH", "/settings/youtube", { cookies: exported() });
  expect(await next()).toBeNull();
  // And the waits begin anew.
  await call("PATCH", "/settings/youtube", { cookies: "" });
  await server.app.jobs.pass("youtube");
  const left = Date.parse(await next()) - Date.now();
  expect(left).toBeLessThanOrEqual(5 * 60_000);
});
