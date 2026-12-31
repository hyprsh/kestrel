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

const levels = (level: string) =>
  Bun.spawnSync([
    process.execPath,
    "-e",
    `import { debug, setLogLevel } from ${JSON.stringify(join(import.meta.dir, "../src/log.ts"))};
     setLogLevel(${JSON.stringify(level)});
     debug(() => { console.log("built"); return "d\\r\\nd http://x.example/get?apikey=secret end"; });
     console.log("i"); console.warn("w"); console.error("e");`,
  ]);

test("each log level shows what is at it and above", () => {
  const shown = (level: string) => {
    const { stdout, stderr } = levels(level);
    return [stdout, stderr].map((out) => out.toString().trim().split("\n"));
  };
  expect(shown("debug")).toEqual([
    ["built", "d d <url> end", "i"],
    ["w", "e"],
  ]);
  expect(shown("info")).toEqual([["i"], ["w", "e"]]);
  expect(shown("warn")).toEqual([[""], ["w", "e"]]);
  expect(shown("error")).toEqual([[""], ["e"]]);
});

test("an unknown log level stops the start", () => {
  const { exitCode, stderr } = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../src/main.ts")],
    { env: { KESTREL_LOG_LEVEL: "loud" } },
  );
  expect(exitCode).toBe(1);
  expect(stderr.toString()).toBe(
    'kestrel: KESTREL_LOG_LEVEL: "loud" is not one of debug, info, warn, error\n',
  );
});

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
