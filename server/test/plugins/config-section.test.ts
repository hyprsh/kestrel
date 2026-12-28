import { afterEach, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { startApp, tempDir } from "../support.ts";
import { deadUrl } from "../fakes.ts";

const running: ReturnType<typeof startApp>[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
});

async function start(yaml: string | null, env: Record<string, string> = {}) {
  const dir = tempDir();
  const configFile = yaml === null ? undefined : join(dir, "config.yaml");
  if (configFile) await Bun.write(configFile, yaml!);
  const app = startApp({ dir, config: { configFile }, env });
  running.push(app);
  return app;
}

const geek = (extra = "") => `plugin_instances:
  - name: Geek
    plugin_id: newznab
    config: { url: ${deadUrl()}, api_key_env: GEEK_KEY }${extra}
`;

test("declares an instance the UI then cannot change, and hands it back when the file drops it", async () => {
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const app = await start(geek(), { GEEK_KEY: "geek-secret" });
  const call = await app.admin();
  const [one] = (await call("GET", "/plugin-instances")).body.items;
  expect(one).toMatchObject({
    name: "Geek",
    from_config_file: true,
    enabled_declared: false,
    secrets_set: ["api_key"],
  });
  expect(
    (await call("PATCH", `/plugin-instances/${one.id}`, { name: "x" })).status,
  ).toBe(409);
  expect((await call("DELETE", `/plugin-instances/${one.id}`, {})).status).toBe(
    409,
  );
  expect(
    (await call("PATCH", `/plugin-instances/${one.id}`, { enabled: false }))
      .status,
  ).toBe(200);
  // The connection test at startup runs on its own and only logs.
  while (
    !warned.mock.calls.some(([line]) =>
      String(line).includes('"Geek" failed its connection test'),
    )
  )
    await Bun.sleep(5);
  expect(JSON.stringify(warned.mock.calls)).not.toContain("geek-secret");
  warned.mockRestore();

  const again = startApp({ dir: app.dir });
  running.push(again);
  const login = again.client();
  await login("POST", "/auth/login", {
    username: "admin",
    password: "correct horse",
  });
  expect((await login("GET", "/plugin-instances")).body.items[0]).toMatchObject(
    { id: one.id, from_config_file: false },
  );
});

test.each([
  [
    "a secret in the file",
    geek().replace("api_key_env: GEEK_KEY", "api_key: geek-secret"),
    "a secret is never written in the file",
  ],
  ["an unset variable", geek(), "GEEK_KEY is not set"],
  [
    "a misspelt key",
    geek("\n    priorty: 1"),
    "unknown key plugin_instances[0].priorty",
  ],
  [
    "a misspelt setting",
    geek().replace("api_key_env", "movie_categorie: 1, api_key_env"),
    "config.movie_categorie",
  ],
  ["no such plugin", geek().replace("newznab", "nzbget"), "no such plugin"],
])("stops the start on %s", async (_, yaml, message) => {
  const env: Record<string, string> = message.includes("not set")
    ? {}
    : { GEEK_KEY: "geek-secret" };
  await expect(start(yaml, env)).rejects.toThrow(message);
});
