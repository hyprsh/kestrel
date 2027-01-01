import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clientIp, type ReverseProxy, trusts } from "../../src/auth/proxy.ts";
import { openStore } from "../../src/db/store.ts";
import { password, startApp, tempDir } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
function start(options?: Parameters<typeof startApp>[0]) {
  const app = startApp(options);
  running.push(app);
  return app;
}
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
});

const loopback = ["127.0.0.0/8", "::1"];

describe("settings", () => {
  test("root folders must be folders Kestrel can write to", async () => {
    const { admin, dir } = start();
    const call = await admin();
    expect((await call("GET", "/settings/root-folders")).body).toEqual({
      movies: [join(dir, "media", "movies")],
      series: [join(dir, "media", "tv")],
      music: [],
      from_config_file: false,
    });

    const file = join(dir, "file");
    writeFileSync(file, "");
    const refused = await call("PATCH", "/settings/root-folders", {
      movies: ["media", join(dir, "nope"), file],
      series: [],
    });
    expect(refused.status).toBe(422);
    expect(
      refused.body.errors.map((e: { field: string; code: string }) => [
        e.field,
        e.code,
      ]),
    ).toEqual([
      ["movies[0]", "not_absolute"],
      ["movies[1]", "not_found"],
      ["movies[2]", "not_directory"],
      ["series", "required"],
    ]);

    expect(
      (await call("PATCH", "/settings/root-folders", { movies: [dir] })).body,
    ).toMatchObject({ movies: [dir], series: [join(dir, "media", "tv")] });
    expect(
      readdirSync(dir).filter((name) =>
        name.startsWith(".kestrel-write-check"),
      ),
    ).toEqual([]);
    const [event] = (await call("GET", "/events?kind=settings_changed")).body
      .items;
    expect(event).toMatchObject({
      message: "Settings changed: root_folders.movies",
      trigger: { kind: "person", actor: "admin" },
    });
  });

  test("a display patch changes what it names", async () => {
    const call = await start().admin();
    await call("PATCH", "/settings/display", {
      upcoming_filters: { kind: "movie" },
    });
    const { body } = await call("PATCH", "/settings/display", {
      season_order: "newest_first",
      upcoming_filters: { wanted_only: true },
    });
    expect(body).toMatchObject({
      season_order: "newest_first",
      seasons_open: "none",
      upcoming_filters: {
        kind: "movie",
        wanted_only: true,
        hide_imported: false,
      },
    });
    expect(
      (
        await call("PATCH", "/settings/display", {
          manual_search_sort: "score_desc",
        })
      ).status,
    ).toBe(422);
  });

  test("a provider key goes in and never comes out", async () => {
    const call = await start().admin();
    const patched = await call("PATCH", "/settings/metadata", {
      tmdb_api_key: " secret-key ",
    });
    expect(patched.body).toEqual({
      tmdb_api_key_set: true,
      tvdb_api_key_set: false,
    });
    expect(
      JSON.stringify((await call("GET", "/events?routine=true")).body),
    ).not.toContain("secret-key");
    expect(
      (await call("PATCH", "/settings/metadata", { tmdb_api_key: "" })).body
        .tmdb_api_key_set,
    ).toBe(false);
  });
});

describe("reverse proxy", () => {
  test("which addresses are trusted, and whose address counts", () => {
    const proxy: ReverseProxy = {
      enabled: true,
      trusted_proxies: ["10.0.0.0/8", "192.168.1.5", "fd00::/8"],
      header: "Remote-User",
    };
    for (const ip of ["10.1.2.3", "::ffff:10.1.2.3", "192.168.1.5", "fd00::1"])
      expect(trusts(proxy, ip)).toBe(true);
    for (const ip of ["11.0.0.1", "192.168.1.6", "fe80::1", "", "nonsense"])
      expect(trusts(proxy, ip)).toBe(false);
    // A short IPv6 range never takes in IPv4 addresses.
    for (const range of ["::/0", "::1/64"])
      expect(trusts({ ...proxy, trusted_proxies: [range] }, "127.0.0.1")).toBe(
        false,
      );
    expect(
      trusts({ ...proxy, trusted_proxies: ["::ffff:10.0.0.1"] }, "10.0.0.1"),
    ).toBe(true);
    expect(clientIp(proxy, "203.0.113.9", "1.2.3.4")).toBe("203.0.113.9");
    expect(clientIp(proxy, "10.0.0.1", "6.6.6.6, 1.2.3.4, 10.0.0.2")).toBe(
      "1.2.3.4",
    );
    expect(clientIp(proxy, "10.0.0.1", "junk, 10.0.0.2")).toBe("10.0.0.1");
  });

  test("its login header counts only from a trusted address", async () => {
    const { admin, client, store } = start();
    const call = await admin();
    expect(
      (await call("PATCH", "/settings/reverse-proxy", { enabled: true }))
        .status,
    ).toBe(422);
    expect(
      (
        await call("PATCH", "/settings/reverse-proxy", {
          trusted_proxies: ["10.0.0.0/33"],
        })
      ).status,
    ).toBe(422);
    expect(
      (await call("PATCH", "/settings/reverse-proxy", { header: "no good" }))
        .status,
    ).toBe(422);

    const viaProxy = client();
    const user = { "Remote-User": "alex" };
    await call("PATCH", "/settings/reverse-proxy", {
      enabled: true,
      trusted_proxies: ["10.0.0.1"],
    });
    expect((await viaProxy("GET", "/auth/me", undefined, user)).status).toBe(
      401,
    );
    expect(
      (await call("GET", "/settings/reverse-proxy")).body.untrusted,
    ).toMatchObject([{ value: "alex", count: 1 }]);

    // Recording is bookkeeping: failing at it turns no login away.
    store.db.run(
      "CREATE TRIGGER full BEFORE UPDATE ON untrusted_proxy_headers BEGIN SELECT RAISE(ABORT, 'full'); END",
    );
    expect((await call("GET", "/auth/me", undefined, user)).status).toBe(200);
    store.db.run("DROP TRIGGER full");
    const put = store.db.query(
      "INSERT INTO untrusted_proxy_headers VALUES (?1, ?1, 1, 0, 0)",
    );
    for (let i = 0; i < 60; i++) put.run(`192.0.2.${i}`);
    expect(
      (await call("GET", "/settings/reverse-proxy")).body.untrusted,
    ).toHaveLength(50);

    await call("PATCH", "/settings/reverse-proxy", {
      trusted_proxies: loopback,
    });
    expect(
      (await viaProxy("GET", "/auth/me", undefined, user)).body,
    ).toMatchObject({ method: "proxy", proxy_user: "alex", username: "admin" });
    // A trusted proxy that says the client came over TLS gets a Secure cookie.
    const login = await viaProxy(
      "POST",
      "/auth/login",
      { username: "admin", password },
      { "X-Forwarded-Proto": "https" },
    );
    expect(login.setCookie).toContain("Secure");
  });
});

describe("the Config File", () => {
  const env = { ADMIN_PASSWORD: password, EMOJI: "🎬🎬🎬🎬" };
  const account =
    "account:\n  username: admin\n  password_env: ADMIN_PASSWORD\n";
  function declare(yaml: string) {
    const dir = tempDir();
    const file = join(dir, "kestrel.yaml");
    writeFileSync(file, yaml.replaceAll("$DIR", dir));
    return { dir, config: { configFile: file } };
  }

  test("a music folder is declared or left out, and is refused inside another", async () => {
    const section = (music: string) =>
      `${account}root_folders:\n  movies: [$DIR]\n  series: [$DIR]\n${music}`;
    const music = tempDir();
    for (const [line, folders] of [
      ["", []],
      [`  music: [${music}]\n`, [music]],
    ] as const) {
      const app = startApp({ ...declare(section(line)), env });
      const call = app.client();
      await call("POST", "/auth/login", { username: "admin", password });
      expect((await call("GET", "/settings/root-folders")).body.music).toEqual([
        ...folders,
      ]);
      await app.stop();
    }
    const inside = declare(section("  music: [$DIR]\n"));
    expect(() => startApp({ ...inside, env })).toThrow("root_folders.music[0]");
  });

  test("sets what it declares, and the UI then cannot", async () => {
    const declared = declare(
      `${account}root_folders:\n  movies: [$DIR]\n  series: [$DIR]\ndisplay:\n  seasons_open: all\nreverse_proxy:\n  enabled: false\n  trusted_proxies: []\n  header: Remote-User\n`,
    );
    const first = startApp({ ...declared, env });
    const call = first.client();
    expect(
      (await call("POST", "/auth/login", { username: "admin", password }))
        .status,
    ).toBe(204);
    expect((await call("GET", "/auth/me")).body.from_config_file).toBe(true);
    expect((await call("GET", "/settings/root-folders")).body).toMatchObject({
      movies: [declared.dir],
      from_config_file: true,
    });
    expect((await call("GET", "/settings/display")).body).toMatchObject({
      seasons_open: "all",
      from_config_file: { seasons_open: true, season_order: false },
    });
    expect(
      (await call("GET", "/settings/reverse-proxy")).body.from_config_file,
    ).toBe(true);

    expect(
      (
        await call("PATCH", "/settings/root-folders", {
          movies: [declared.dir],
        })
      ).status,
    ).toBe(409);
    expect(
      (await call("PATCH", "/settings/reverse-proxy", { header: "X" })).status,
    ).toBe(409);
    expect(
      (await call("PATCH", "/settings/display", { seasons_open: "none" }))
        .status,
    ).toBe(409);
    expect(
      (
        await call("PATCH", "/settings/display", {
          season_order: "newest_first",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("POST", "/account/password", {
          current_password: password,
          new_password: "a new password",
        })
      ).status,
    ).toBe(409);
    // Not every section can be declared yet, so the wizard still has work.
    expect((await call("GET", "/setup")).body).toMatchObject({
      completed: false,
      sections: { account: "done", root_folders: "done" },
    });
    const logged = (await call("GET", "/events?kind=settings_changed")).body
      .items.length;
    await first.app.stop();
    first.store.close();

    // Starting again on the same file changes nothing, and the session lives.
    const again = start({ ...declared, env, dir: declared.dir });
    expect(
      (
        await again.client()("POST", "/auth/login", {
          username: "admin",
          password,
        })
      ).status,
    ).toBe(204);
    const second = again.client();
    await second("POST", "/auth/login", { username: "admin", password });
    const events = (await second("GET", "/events?kind=settings_changed")).body
      .items;
    // Only the display change made by hand is new.
    expect(events).toHaveLength(logged);
  });

  test("pausing Grabs and another setting at once says both", () => {
    const declared = declare(
      "pause_grabs: true\ndisplay:\n  seasons_open: all\n",
    );
    const { app } = startApp({ ...declared, env });
    expect(app.history.list().map((e) => [e.message, e.reason])).toEqual(
      expect.arrayContaining([
        ["Grabs paused", "declared in the Config File"],
        [
          "Settings changed: display.seasons_open",
          "declared in the Config File",
        ],
      ]),
    );
  });

  test.each([
    ["nonsense: 1\n", "unknown key nonsense"],
    [
      "display:\n  season_ordr: newest_first\n",
      "unknown key display.season_ordr",
    ],
    ["display:\n", "display has no value"],
    ["display: {}\n", "at least one"],
    ["account:\n  username: admin\n", "password_env"],
    [
      "account:\n  username: admin\n  password_env: MISSING\n",
      "MISSING is not set",
    ],
    ["- a\n", "must be a map"],
    [
      "display:\n  seasons_open: all\ndisplay:\n  season_order: newest_first\n",
      "display is there twice",
    ],
    ["account:\n  username: admin\n  password_env: EMOJI\n", "at least 8"],
    [
      "reverse_proxy:\n  enabled: true\n  trusted_proxies: []\n  header: Remote-User\n",
      "reverse_proxy.trusted_proxies:",
    ],
  ])("%j stops the start", (yaml, message) => {
    const declared = declare(yaml);
    expect(() => startApp({ ...declared, env, dir: declared.dir })).toThrow(
      message,
    );
    rmSync(declared.dir, { recursive: true, force: true });
  });

  test("an error never repeats a secret", () => {
    for (const yaml of [
      "account:\n  username: admin\n  password_env: hunter2 hunter2\n",
      "account: [hunter2 hunter2\n",
    ]) {
      const declared = declare(yaml);
      let message = "";
      try {
        startApp({ ...declared, env, dir: declared.dir });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain("config file");
      expect(message).not.toContain("hunter2");
      rmSync(declared.dir, { recursive: true, force: true });
    }
  });

  test("a new username alone keeps the sessions, a new password ends them", async () => {
    const declared = declare(account);
    const first = startApp({ ...declared, env, dir: declared.dir });
    const call = first.client();
    const login = await call("POST", "/auth/login", {
      username: "admin",
      password,
    });
    const cookie = { Cookie: login.setCookie!.split(";")[0]! };
    await first.app.stop();
    first.store.close();

    writeFileSync(
      declared.config.configFile,
      account.replace("admin", "owner"),
    );
    const renamed = startApp({ ...declared, env, dir: declared.dir });
    expect(
      (await renamed.client()("GET", "/auth/me", undefined, cookie)).body,
    ).toMatchObject({ username: "owner" });
    await renamed.app.stop();
    renamed.store.close();

    const changed = start({
      ...declared,
      env: { ADMIN_PASSWORD: "a new password" },
      dir: declared.dir,
    });
    expect(
      (await changed.client()("GET", "/auth/me", undefined, cookie)).status,
    ).toBe(401);
  });

  test("one bad section leaves all of them unapplied", () => {
    const declared = declare(
      `${account}root_folders:\n  movies: [$DIR/missing]\n  series: [$DIR]\n`,
    );
    expect(() => startApp({ ...declared, env, dir: declared.dir })).toThrow(
      "does not exist",
    );
    const store = openStore(declared.dir);
    expect(store.db.query("SELECT 1 FROM account").get()).toBeNull();
    store.close();
    rmSync(declared.dir, { recursive: true, force: true });
  });
});

test("a copy that failed is not taken for one", () => {
  const dir = tempDir();
  const store = openStore(dir);
  const real = store.db.query.bind(store.db);
  const broken = spyOn(store.db, "query").mockImplementation(((sql: string) => {
    if (!sql.startsWith("VACUUM")) return real(sql);
    return {
      run: (target: string) => {
        writeFileSync(target, "");
        throw new Error("database or disk is full");
      },
    };
  }) as never);
  expect(() => store.backupDaily(1_700_000_000_000)).toThrow("full");
  expect(readdirSync(join(dir, "backups"))).toEqual([]);
  broken.mockRestore();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a daily copy of the database, a week of them kept", () => {
  const dir = tempDir();
  const store = openStore(dir);
  const day = 24 * 3_600_000;
  const at = (i: number) => 1_700_000_000_000 + i * day;
  const copies = () => readdirSync(join(dir, "backups")).sort();
  store.backupDaily(at(1));
  store.backupDaily(at(1) + 3_600_000);
  expect(copies()).toEqual([`kestrel-daily-${at(1)}.db`]);
  for (let i = 2; i <= 9; i++) store.backupDaily(at(i));
  expect(copies()).toHaveLength(7);
  expect(copies()[0]).toBe(`kestrel-daily-${at(3)}.db`);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});
