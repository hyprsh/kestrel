import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createAccounts } from "../../src/auth/accounts.ts";
import { resetPassword } from "../../src/auth/reset-password.ts";
import { loadConfig } from "../../src/config.ts";
import { openStore } from "../../src/db/store.ts";
import { createDocuments } from "../../src/settings/documents.ts";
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

describe("setup and login", () => {
  test("the account is made once, and logs in", async () => {
    const { client } = start();
    const call = client();
    expect(await call("GET", "/setup")).toMatchObject({
      status: 200,
      body: {
        account_exists: false,
        completed: false,
        sections: { account: "todo" },
      },
    });
    expect(
      await call("POST", "/setup/account", {
        username: "admin",
        password: "short",
      }),
    ).toMatchObject({
      status: 422,
      body: { errors: [{ field: "password", code: "too_short" }] },
    });
    expect(
      (await call("POST", "/setup/account", { username: "  ", password }))
        .status,
    ).toBe(422);

    const made = await call("POST", "/setup/account", {
      username: " admin ",
      password,
    });
    expect(made).toMatchObject({
      status: 201,
      body: {
        username: "admin",
        role: "admin",
        method: "session",
        proxy_user: null,
      },
    });
    expect(made.setCookie).toContain("HttpOnly");
    expect(made.setCookie).toContain("SameSite=Lax");
    expect(made.setCookie).toContain("Path=/;");
    expect(made.setCookie).not.toContain("Secure");

    expect(
      await call("POST", "/setup/account", { username: "other", password }),
    ).toMatchObject({ status: 409 });
    expect(
      (
        await client()("POST", "/setup/account", {
          username: "other",
          password,
        })
      ).status,
    ).toBe(401);
    expect((await client()("GET", "/setup")).status).toBe(401);
  });

  test("before an account exists, login says to set up", async () => {
    expect(
      await start().client()("POST", "/auth/login", {
        username: "admin",
        password,
      }),
    ).toMatchObject({ status: 401, body: { code: "setup_required" } });
  });

  test("logout ends this session, logout everywhere ends all", async () => {
    const { client, admin } = start();
    const first = await admin();
    const second = client();
    expect(
      (
        await second("POST", "/auth/login", {
          username: "admin",
          password: "wrong password",
        })
      ).status,
    ).toBe(401);
    expect(
      (await second("POST", "/auth/login", { username: "nobody", password }))
        .status,
    ).toBe(401);
    expect(
      (await second("POST", "/auth/login", { username: "admin", password }))
        .status,
    ).toBe(204);

    const out = await second("POST", "/auth/logout", {});
    expect(out.status).toBe(204);
    expect(out.headers.getSetCookie()).toHaveLength(1);
    expect(out.setCookie).toContain("Max-Age=0");
    expect((await second("GET", "/auth/me")).status).toBe(401);
    expect((await first("GET", "/auth/me")).status).toBe(200);

    await second("POST", "/auth/login", { username: "admin", password });
    expect((await second("POST", "/auth/logout-everywhere", {})).status).toBe(
      204,
    );
    expect((await first("GET", "/auth/me")).status).toBe(401);
  });

  test("the cookie is scoped to the base URL", async () => {
    const call = start({ config: { baseUrl: "/k" } }).client();
    expect(
      (await call("POST", "/setup/account", { username: "admin", password }))
        .setCookie,
    ).toContain("Path=/k;");
  });

  test("a new password ends every other session", async () => {
    const { client, admin } = start();
    const call = await admin();
    const other = client();
    await other("POST", "/auth/login", { username: "admin", password });

    expect(
      await call("POST", "/account/password", {
        current_password: "not it at all",
        new_password: "a new password",
      }),
    ).toMatchObject({
      status: 422,
      body: { errors: [{ field: "current_password" }] },
    });
    expect(
      (
        await call("POST", "/account/password", {
          current_password: password,
          new_password: "short",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("POST", "/account/password", {
          current_password: password,
          new_password: "a new password",
        })
      ).status,
    ).toBe(204);
    expect((await call("GET", "/auth/me")).status).toBe(200);
    expect((await other("GET", "/auth/me")).status).toBe(401);
    expect(
      (
        await other("POST", "/auth/login", {
          username: "admin",
          password: "a new password",
        })
      ).status,
    ).toBe(204);
  });

  test("five wrong passwords slow the address down, even with the right one", async () => {
    const { client, admin } = start();
    await admin();
    const call = client();
    for (let i = 0; i < 5; i++)
      expect(
        (
          await call("POST", "/auth/login", {
            username: "admin",
            password: "wrong password",
          })
        ).status,
      ).toBe(401);
    const blocked = await call("POST", "/auth/login", {
      username: "admin",
      password,
    });
    expect(blocked).toMatchObject({
      status: 429,
      body: { code: "rate_limited" },
    });
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  test("setup completes only when every section is done", async () => {
    const { admin, store } = start();
    const call = await admin();
    const early = await call("POST", "/setup/complete", {});
    expect(early.status).toBe(422);
    expect(early.body.errors.map((e: { field: string }) => e.field)).toContain(
      "sections.indexer",
    );

    const put = store.db.query(
      "INSERT INTO settings (key, value) VALUES (?, ?)",
    );
    put.run("language_region", "{}");
    put.run("root_folders", JSON.stringify({ movies: ["/a"], series: ["/b"] }));
    const plugin = store.db.query(
      "INSERT INTO plugin_instances (contract, plugin_id, name, config) VALUES (?, 'x', ?, '{}')",
    );
    plugin.run("download_client.v1", "client");
    plugin.run("indexer.v1", "indexer");
    store.db
      .run(`INSERT INTO profiles (key, name, resolution, position, language_rule, original_language)
      VALUES ('p', 'p', 'hd', 0, 'en', 'reject')`);
    const version = store.db.query(
      "INSERT INTO version_defaults (kind, resolution, profile_key) VALUES (?, 'hd', 'p')",
    );
    version.run("movie");
    expect(
      (await call("POST", "/setup/complete", {})).body.errors.map(
        (e: { field: string }) => e.field,
      ),
    ).toEqual(["sections.version_defaults"]);
    version.run("series");
    expect((await call("POST", "/setup/complete", {})).status).toBe(204);
    expect((await call("GET", "/setup")).body.completed).toBe(true);
  });
});

describe("the API key", () => {
  test("is shown once, works in its header and stops working once rotated", async () => {
    const { client, admin } = start();
    const call = await admin();
    expect((await call("GET", "/api-key")).body).toEqual({
      prefix: null,
      created_at: null,
      from_environment: false,
    });
    const made = await call("POST", "/api-key", {});
    expect(made.status).toBe(201);
    const key: string = made.body.key;
    expect(key).toMatch(/^kst_[A-Z2-7]{52}$/);
    const shown = (await call("GET", "/api-key")).body;
    expect(shown.prefix).toBe(key.slice(0, 8));
    expect(JSON.stringify(shown)).not.toContain(key);

    const script = client();
    expect(
      (await script("GET", "/auth/me", undefined, { "X-Api-Key": key })).body,
    ).toMatchObject({ method: "api_key", username: "admin" });
    expect((await script("GET", `/auth/me?apikey=${key}`)).status).toBe(401);
    await call("POST", "/api-key", {});
    expect(
      (await script("GET", "/auth/me", undefined, { "X-Api-Key": key })).status,
    ).toBe(401);
  });

  test("from the environment replaces a generated one for good", async () => {
    const dir = tempDir();
    const before = startApp({ dir });
    await (
      await before.admin()
    )("POST", "/api-key", {});
    await before.app.stop();
    before.store.close();

    const key = `kst_${"A".repeat(32)}`;
    const { client } = start({ dir, config: { apiKey: key } });
    const call = client();
    expect(
      (await call("GET", "/api-key", undefined, { "X-Api-Key": key })).body,
    ).toMatchObject({ prefix: "kst_AAAA", from_environment: true });
    expect(
      (await call("POST", "/api-key", {}, { "X-Api-Key": key })).status,
    ).toBe(409);
  });
});

test("a session slides for 30 days of use and then dies", () => {
  const dir = tempDir();
  const store = openStore(dir);
  let now = 1_000_000;
  const accounts = createAccounts({
    store,
    documents: createDocuments(store),
    baseUrl: "",
    now: () => now,
  });
  accounts.create("admin", password);
  const token = accounts.startSession(false).split(";")[0]!;
  const ask = () =>
    accounts.guard.authenticate(
      new Request("http://x/", { headers: { Cookie: token } }),
      "127.0.0.1",
      new Headers(),
    );
  const day = 24 * 3_600_000;
  now += 29 * day;
  expect(ask()).not.toBeNull();
  now += 29 * day;
  expect(ask()).not.toBeNull();
  now += 31 * day;
  expect(ask()).toBeNull();
  expect(accounts.pruneSessions()).toBe(1);
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("reset-password", () => {
  test("sets the password and ends every session, while the server runs", async () => {
    const { dir, client, admin } = start();
    const call = await admin();
    const config = loadConfig({ KESTREL_CONFIG_DIR: dir });
    await expect(
      resetPassword(config, [], async () => "short"),
    ).rejects.toThrow("at least 8");
    const requester = openStore(dir);
    requester.db.run(
      "INSERT INTO sessions (id, created_at, expires_at, requester_id, requester_name) VALUES ('r', 0, 9e15, '1', 'sam')",
    );
    await resetPassword(config, [], async () => "a new password");
    expect(requester.db.query("SELECT 1 FROM sessions").all()).toEqual([]);
    requester.close();
    expect((await call("GET", "/auth/me")).status).toBe(401);
    expect(
      (
        await client()("POST", "/auth/login", {
          username: "admin",
          password: "a new password",
        })
      ).status,
    ).toBe(204);
  });

  test("refuses an account the Config File declares, without asking for anything", async () => {
    const dir = tempDir();
    const file = join(dir, "kestrel.yaml");
    writeFileSync(
      file,
      "account:\n  username: admin\n  password_env: ADMIN_PASSWORD\n",
    );
    const config = loadConfig({
      KESTREL_CONFIG_DIR: dir,
      KESTREL_CONFIG_FILE: file,
    });
    let asked = false;
    await expect(
      resetPassword(config, [], async () => ((asked = true), password)),
    ).rejects.toThrow("ADMIN_PASSWORD");
    expect(asked).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});
