import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const freePort = async () => {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = server;
  await server.stop(true);
  return port;
};

test("a build says which version and commit it is", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kestrel-"));
  // Without this the started server would ask GitHub.
  writeFileSync(join(dir, "config.yaml"), "check_github_updates: false\n");
  const port = await freePort();
  const key = `kst_${"A".repeat(32)}`;
  const server = Bun.spawn(
    [
      process.execPath,
      "--define",
      'KESTREL_VERSION="1.2.3"',
      "--define",
      'KESTREL_COMMIT="abc1234"',
      join(import.meta.dir, "../src/main.ts"),
    ],
    {
      env: {
        KESTREL_PORT: String(port),
        KESTREL_CONFIG_DIR: dir,
        KESTREL_DATA_DIR: dir,
        KESTREL_CONFIG_FILE: join(dir, "config.yaml"),
        KESTREL_API_KEY: key,
      },
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  try {
    let output = "";
    for await (const chunk of server.stdout) {
      output += new TextDecoder().decode(chunk);
      if (output.includes("kestrel started")) break;
    }
    await fetch(`http://localhost:${port}/api/v2/setup/account`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "a long enough password",
      }),
    });
    const about = await fetch(`http://localhost:${port}/api/v2/about`, {
      headers: { "X-Api-Key": key },
    });
    expect(await about.json()).toMatchObject({
      version: "1.2.3",
      commit: "abc1234",
    });
  } finally {
    server.kill();
    await server.exited;
    rmSync(dir, { recursive: true, force: true });
  }
});
