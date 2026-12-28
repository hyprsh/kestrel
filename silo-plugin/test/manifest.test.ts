import { expect, test } from "bun:test";
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
import { PluginManifestSchema } from "../src/gen/silo/plugin/v1/common_pb.ts";
import embedded from "../manifest.json";

const manifest = fromJson(
  PluginManifestSchema,
  embedded as unknown as JsonValue,
);

test("declares the three capabilities", () => {
  expect(manifest.capabilities.map((c) => c.type)).toEqual([
    "request_router.v1",
    "issue_tracker.v1",
    "scan_source.v1",
  ]);
  expect(manifest.capabilities[0]!.requestRouter).toMatchObject({
    supportsSeasons: true,
    reportsDownloadProgress: true,
  });
  expect(manifest.capabilities[1]!.issueTracker!.categories).toEqual([
    "video",
    "audio",
    "subtitles",
    "version",
  ]);
});

// Silo drops wording that is longer.
test("the wording is within Silo's limits", () => {
  const { step, queued, downloading } =
    manifest.capabilities[0]!.requestRouter!.wording!;
  expect([...step].length).toBeLessThanOrEqual(24);
  for (const wording of [queued!, downloading!]) {
    expect([...wording.label].length).toBeLessThanOrEqual(24);
    expect([...wording.detail].length).toBeLessThanOrEqual(140);
  }
});

test("the form's fields are the ones the connection's schema allows", () => {
  const { jsonSchema, adminForm } = manifest.capabilities[0]!.configSchema[0]!;
  const keys = Object.keys(JSON.parse(jsonSchema).properties).sort();
  expect(adminForm!.fields.map((f) => f.key).sort()).toEqual(keys);
});
