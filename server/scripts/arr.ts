// The Radarr and Sonarr the test data is recorded from, run as throwaway
// containers. test/release/testdata/README.md lists the same pins.
import { randomUUID } from "node:crypto";

export const pins = {
  radarr: {
    version: "5.28.0.10274",
    commit: "54cbbe05d976ac053744012f8b48d44e384e2d41",
    image: "ghcr.io/hotio/radarr:release-5.28.0.10274",
    imageDigest:
      "sha256:42ca21d9bab4df84af1898e7256256b85a04b207e72c620ac382ac4151d65dd0",
    port: 7878,
  },
  sonarr: {
    version: "4.0.20.3014",
    commit: "cab419ade8ac7fcab5bf80394ee492abd35d5f5a",
    image: "ghcr.io/hotio/sonarr:release-4.0.20.3014",
    imageDigest:
      "sha256:afc94d6134d3e21162bc86b82afee332c7555bedf4a29b710edcd794c9c38e1d",
    port: 8989,
  },
};

export type App = keyof typeof pins;
export const apps = Object.keys(pins) as App[];

export const endpoint = "GET /api/v3/parse?title=";

/** The committed data is JSON on one line. */
export const writeJson = (path: string, data: unknown) =>
  Bun.write(path, `${JSON.stringify(data)}\n`);

/** Starts the pinned container, which goes away with this process, and waits until it answers. */
export async function start(app: App) {
  const { version, image, imageDigest, port } = pins[app];
  const engine = ["docker", "podman"].find((name) => Bun.which(name));
  if (!engine) throw new Error("needs docker or podman");
  const run = (...args: string[]) => {
    const { exitCode, stdout } = Bun.spawnSync([engine, ...args], {
      stderr: "inherit",
    });
    if (exitCode) throw new Error(`${engine} ${args[0]} failed`);
    return stdout.toString().trim();
  };

  const name = `kestrel-record-${app}-${process.pid}`;
  const key = randomUUID().replaceAll("-", "");
  const env = app.toUpperCase();
  process.on("exit", () =>
    Bun.spawnSync([engine, "rm", "-f", "-v", name], { stderr: "ignore" }),
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => process.exit(1));
  run(
    ...["run", "-d", "--name", name, "-p", `127.0.0.1::${port}`],
    ...["-e", `${env}__AUTH__APIKEY=${key}`],
    ...["-e", `${env}__AUTH__METHOD=External`],
    ...["-e", `${env}__AUTH__REQUIRED=DisabledForLocalAddresses`],
    // Podman takes a tag or a digest, not both.
    `${image.slice(0, image.lastIndexOf(":"))}@${imageDigest}`,
  );
  const base = `http://${run("port", name, `${port}/tcp`)}/api/v3`;

  /** GETs a path, or POSTs the body to it. */
  async function api(path: string, body?: unknown): Promise<any> {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "X-Api-Key": key, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90_000),
    });
    if (!res.ok)
      throw new Error(`${app} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  }

  console.log(`waiting for ${app}`);
  let status: { version: string } | undefined;
  for (let i = 0; !status; i++) {
    try {
      status = await api("/system/status");
    } catch (error) {
      if (i === 60) throw error;
      await Bun.sleep(3000);
    }
  }
  if (status!.version !== version)
    throw new Error(`${app} is ${status!.version}, the pin is ${version}`);

  return {
    api,
    parse: (title: string) => api(`/parse?title=${encodeURIComponent(title)}`),
    exec: (...command: string[]) => run("exec", name, ...command),
  };
}
