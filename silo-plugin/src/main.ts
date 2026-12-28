// The Kestrel Silo plugin.
import { create, toJsonString } from "@bufbuild/protobuf";
import { capabilities } from "./capabilities.ts";
import {
  GetManifestResponseSchema,
  PluginManifestSchema,
  Runtime,
} from "./gen/silo/plugin/v1/common_pb.ts";
import { loadManifest } from "./manifest.ts";
import { serve } from "./serve.ts";

const manifest = await loadManifest();

if (process.argv[2] === "manifest") {
  console.log(
    toJsonString(PluginManifestSchema, manifest, { prettySpaces: 2 }),
  );
} else {
  serve((router) => {
    router.service(Runtime, {
      getManifest: () => create(GetManifestResponseSchema, { manifest }),
      configure: () => ({}),
      bindHostBroker: () => ({}),
    });
    capabilities(router);
  });
}
