import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app.ts";
import { openStore } from "../src/db/store.ts";

const tmp = mkdtempSync(join(tmpdir(), "kestrel-web-"));
const dist = join(tmp, "dist");
mkdirSync(join(dist, "assets"), { recursive: true });
writeFileSync(
  join(dist, "index.html"),
  '<base href="/" /><title>Kestrel</title>',
);
writeFileSync(join(dist, "favicon.svg"), "<svg/>");
writeFileSync(join(dist, "manifest.webmanifest"), "{}");
writeFileSync(join(dist, "assets", "app-1a2b.js"), "export const app = 1");
writeFileSync(join(tmp, "secret.txt"), "no");

const store = openStore(tmp);
const app = createApp({
  config: { port: 0, baseUrl: "/kestrel", dataDir: tmp },
  store,
  web: dist,
});
const get = (path: string, init?: RequestInit) =>
  fetch(new URL(path, app.server.url), { decompress: false, ...init });

afterAll(async () => {
  await app.stop();
  store.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe("the web app", () => {
  it("answers its own paths with the page, whose base is the prefix", async () => {
    for (const path of [
      "/kestrel",
      "/kestrel/",
      "/kestrel/index.html",
      "/kestrel/library/7",
    ]) {
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe(
        "text/html; charset=utf-8",
      );
      expect(response.headers.get("Cache-Control")).toBe("no-cache");
      expect(await response.text()).toContain('<base href="/kestrel/" />');
    }
  });

  it("serves a built file, and a hashed one gzipped and for good", async () => {
    const icon = await get("/kestrel/favicon.svg");
    expect(icon.headers.get("Content-Type")).toStartWith("image/svg+xml");
    expect(
      (await get("/kestrel/manifest.webmanifest")).headers.get("Content-Type"),
    ).toBe("application/manifest+json");
    const script = await get("/kestrel/assets/app-1a2b.js", {
      headers: { "Accept-Encoding": "br, gzip" },
    });
    expect(script.headers.get("Cache-Control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(script.headers.get("Content-Encoding")).toBe("gzip");
    expect(new TextDecoder().decode(Bun.gunzipSync(await script.bytes()))).toBe(
      "export const app = 1",
    );
    const plain = await get("/kestrel/assets/app-1a2b.js", {
      headers: { "Accept-Encoding": "identity" },
    });
    expect(plain.headers.get("Content-Encoding")).toBeNull();
    expect(await plain.text()).toBe("export const app = 1");
  });

  it("serves nothing else", async () => {
    for (const path of [
      "/kestrel/assets/gone.js",
      "/kestrel/assets/%2e%2e%2f%2e%2e%2fsecret.txt",
      "/kestrel/..%2fsecret.txt",
      "/",
      "/library",
      "/kestrelish",
    ]) {
      expect([path, (await get(path)).status]).toEqual([path, 404]);
    }
    expect((await get("/kestrel/library", { method: "POST" })).status).toBe(
      404,
    );
    expect(
      (await get("/kestrel/api/v2/gone")).headers.get("Content-Type"),
    ).toContain("json");
  });
});
