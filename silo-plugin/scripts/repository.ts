// Prints silo-repository.json for a release: bun scripts/repository.ts 1.2.3
//
// It is Silo's catalog format (Silo-Server/silo-plugins' manifest.json) with this one plugin in it. Users add
// https://github.com/hyprsh/kestrel/releases/latest/download/silo-repository.json in Silo. The format is not documented
// anywhere else, so a Silo release that changes it needs this updated.
import { fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import embedded from "../manifest.json";
import { PluginManifestSchema } from "../src/gen/silo/plugin/v1/common_pb.ts";

const repo = "https://github.com/hyprsh/kestrel";

export function repository(version: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error(`${JSON.stringify(version)} is not a release version`);
  const manifest = fromJson(
    PluginManifestSchema,
    embedded as unknown as JsonValue,
  );
  manifest.version = version;
  // The checksum is each binary's own; checksums.txt carries them.
  manifest.checksum = "";
  const base = `${repo}/releases/download/v${version}`;
  return {
    plugins: [
      {
        // Silo reads this with Go's encoding/json, not protojson: snake_case names and enums as numbers.
        manifest: toJson(PluginManifestSchema, manifest, {
          useProtoFieldName: true,
          enumAsInteger: true,
        }),
        repo_url: repo,
        checksums_url: `${base}/checksums.txt`,
        binaries: Object.fromEntries(
          manifest.supportedPlatforms.map(({ os, arch }) => [
            `${os}/${arch}`,
            { url: `${base}/kestrel-silo-${os}-${arch}` },
          ]),
        ),
      },
    ],
  };
}

if (import.meta.main)
  console.log(JSON.stringify(repository(Bun.argv[2] ?? ""), null, 2));
