import { expect, test } from "bun:test";
import { repository } from "../scripts/repository.ts";

test("names a release's binaries for Silo, enums as numbers", () => {
  const [entry] = repository("1.2.3").plugins;
  const base = "https://github.com/hyprsh/kestrel/releases/download/v1.2.3";
  expect(entry!.binaries).toEqual({
    "linux/amd64": { url: `${base}/kestrel-silo-linux-amd64` },
    "linux/arm64": { url: `${base}/kestrel-silo-linux-arm64` },
    "darwin/arm64": { url: `${base}/kestrel-silo-darwin-arm64` },
  });
  expect(entry!.checksums_url).toBe(`${base}/checksums.txt`);
  expect(entry!.manifest).toMatchObject({
    plugin_id: "hyprsh.kestrel",
    version: "1.2.3",
    silo_api_version: "v1",
  });
  expect(entry!.manifest).not.toHaveProperty("checksum");
  expect(JSON.stringify(entry!.manifest)).not.toContain("ADMIN_FORM_CONTROL");
});

test("refuses what is not a release version", () => {
  expect(() => repository("edge")).toThrow();
});
