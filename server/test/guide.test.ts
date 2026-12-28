// What the user guides show is what works.
import { expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { startApp, tempDir } from "./support.ts";

const repo = join(import.meta.dir, "../..");

/** A Markdown file's fenced blocks whose info string is `info`. */
async function blocks(file: string, info: string): Promise<string[]> {
  const text = await Bun.file(join(repo, file)).text();
  return [...text.matchAll(/^```(.*)\n([\s\S]*?)^```$/gm)]
    .filter((m) => m[1] === info)
    .map((m) => m[2]!);
}

const example = async () => {
  const found = await blocks(
    "docs/guide/configuration.md",
    "yaml kestrel.yaml",
  );
  expect(found).toHaveLength(1);
  return found[0]!;
};

/** The environment variables the example's `<field>_env` keys name. */
const envNames = (yaml: string) =>
  [...yaml.matchAll(/\b\w+_env:\s*(\w+)/g)].map((m) => m[1]!);

test("Getting started has the README's compose file", async () => {
  const [readme, guide] = await Promise.all(
    ["README.md", "docs/guide/getting-started.md"].map((file) =>
      blocks(file, "yaml compose.yaml"),
    ),
  );
  expect(readme).toHaveLength(1);
  expect(guide).toEqual(readme!);
});

test("the guide's example Config File starts a fresh Kestrel and leaves nothing to set up", async () => {
  const yaml = await example();
  const dir = tempDir();
  // Root folders must exist, so /data moves into the temporary folder.
  const body = yaml.replaceAll("/data/", `${dir}/data/`);
  const { root_folders } = Bun.YAML.parse(body) as {
    root_folders: { movies: string[]; series: string[] };
  };
  for (const folder of [...root_folders.movies, ...root_folders.series])
    mkdirSync(folder, { recursive: true });
  const file = join(dir, "kestrel.yaml");
  await Bun.write(file, body);
  const env = Object.fromEntries(
    envNames(yaml).map((name) => [name, `secret-${name}`]),
  );

  const running = startApp({ config: { configFile: file }, env });
  try {
    const call = running.client();
    const { account } = Bun.YAML.parse(body) as {
      account: { username: string; password_env: string };
    };
    expect(
      (
        await call("POST", "/auth/login", {
          username: account.username,
          password: env[account.password_env],
        })
      ).status,
    ).toBe(204);
    expect((await call("GET", "/setup")).body.completed).toBe(true);
  } finally {
    await running.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the guide's compose snippet mounts the Config File and passes every variable the example names", async () => {
  const snippet = (await blocks("docs/guide/configuration.md", "yaml")).find(
    (block) => block.includes("KESTREL_CONFIG_FILE"),
  );
  const { services } = Bun.YAML.parse(snippet!) as {
    services: { kestrel: { environment: string[]; volumes: string[] } };
  };
  const environment = new Map(
    services.kestrel.environment.map(
      (entry) => entry.split("=", 2) as [string, string],
    ),
  );
  const file = environment.get("KESTREL_CONFIG_FILE")!;
  expect(
    services.kestrel.volumes.map((volume) => volume.split(":")[1]),
  ).toContain(file);
  for (const name of envNames(await example()))
    expect([...environment.keys()]).toContain(name);
});
