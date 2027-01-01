import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppOptions, createApp } from "../src/app.ts";
import { openStore } from "../src/db/store.ts";

export const tempDir = () => mkdtempSync(join(tmpdir(), "kestrel-"));

export const password = "correct horse";

/** A running server over its own config dir, and a client that keeps its cookie like a browser. */
export function startApp(
  options: {
    config?: Partial<AppOptions["config"]>;
    env?: Record<string, string>;
    dir?: string;
    prober?: AppOptions["prober"];
    audioProber?: AppOptions["audioProber"];
    ytdlp?: AppOptions["ytdlp"];
    pictureFetch?: AppOptions["pictureFetch"];
    youtubeSleep?: AppOptions["youtubeSleep"];
    youtubeDisk?: AppOptions["youtubeDisk"];
    music?: AppOptions["music"];
  } = {},
) {
  const dir = options.dir ?? tempDir();
  const store = openStore(dir);
  const app = createApp({
    config: { port: 0, baseUrl: "", dataDir: dir, ...options.config },
    env: options.env ?? {},
    store,
    prober: options.prober,
    audioProber: options.audioProber,
    ytdlp: options.ytdlp,
    pictureFetch: options.pictureFetch,
    youtubeSleep: options.youtubeSleep ?? (async () => {}),
    // The disk the tests run on may be nearly full.
    youtubeDisk:
      options.youtubeDisk ??
      (() => ({ free: 2 ** 40, total: 2 ** 40, filesystem: null })),
    music: options.music,
  });
  const base = options.config?.baseUrl ?? "";

  function client() {
    let cookie = "";
    return async function call(
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = {},
      signal?: AbortSignal,
    ) {
      const response = await fetch(
        new URL(`${base}/api/v2${path}`, app.server.url),
        {
          method,
          headers: {
            "Content-Type": "application/json",
            ...(cookie && { Cookie: cookie }),
            ...headers,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal,
        },
      );
      const set = response.headers.getSetCookie().at(-1);
      if (set)
        cookie = set.split(";")[0]!.endsWith("=") ? "" : set.split(";")[0]!;
      const text = await response.text();
      return {
        status: response.status,
        headers: response.headers,
        setCookie: set,
        body: text ? JSON.parse(text) : null,
      };
    };
  }

  return {
    app,
    store,
    dir,
    client,
    /** A client logged in as the admin it just created. */
    async admin() {
      const call = client();
      const made = await call("POST", "/setup/account", {
        username: "admin",
        password,
      });
      if (made.status !== 201)
        throw new Error(`setup/account answered ${made.status}`);
      return call;
    },
    async stop() {
      await app.stop();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
