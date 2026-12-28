// The plugin's manifest, stamped as the Go SDK's LoadWithChecksum does: Silo
// compares what `manifest` prints at install time with what the running plugin
// answers, checksum included.
import { fromJson, type JsonValue } from "@bufbuild/protobuf";
// The Go plugin's manifest until the port replaces it.
import embedded from "../../internal/silo/manifest.json";
import {
  PluginManifestSchema,
  type PluginManifest,
} from "./gen/silo/plugin/v1/common_pb.ts";

// Set with `bun build --define PLUGIN_VERSION='"1.2.3"'`.
declare const PLUGIN_VERSION: string;

export async function loadManifest(): Promise<PluginManifest> {
  const manifest = fromJson(
    PluginManifestSchema,
    embedded as unknown as JsonValue,
  );
  manifest.version =
    typeof PLUGIN_VERSION === "string" ? PLUGIN_VERSION : "0.0.0";
  const binary = await Bun.file(process.execPath).arrayBuffer();
  manifest.checksum = new Bun.CryptoHasher("sha256")
    .update(binary)
    .digest("hex");
  return manifest;
}
