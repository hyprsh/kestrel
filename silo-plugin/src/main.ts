// The Kestrel Silo plugin in TypeScript. So far a proof of the protocol: the
// capability methods are stand-ins until Kestrel's new API exists.
import { create, toJsonString } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  GetManifestResponseSchema,
  PluginManifestSchema,
  Runtime,
} from "./gen/silo/plugin/v1/common_pb.ts";
import { IssueTracker } from "./gen/silo/plugin/v1/issue_tracker_pb.ts";
import { RequestRouter } from "./gen/silo/plugin/v1/request_router_pb.ts";
import {
  ScanSource,
  ScanSourceChangeScope,
} from "./gen/silo/plugin/v1/scan_source_pb.ts";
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
    router.service(RequestRouter, {
      // Calls out over HTTP, as every real method will.
      async testConnection({ connection }) {
        const answer = await fetch(`${connection?.baseUrl}/api/v1/system`, {
          headers: { "X-Api-Key": connection?.apiKey ?? "" },
        });
        return { ok: answer.ok, message: await answer.text() };
      },
    });
    router.service(ScanSource, {
      pollChanges: ({ marker }) => ({
        nextMarker: marker,
        changes: [
          {
            sourcePath: "/media/movies/Example",
            scope: ScanSourceChangeScope.SUBTREE,
          },
        ],
      }),
    });
    router.service(IssueTracker, {
      testConnection: () => {
        throw new ConnectError("not ported yet", Code.Unavailable);
      },
    });
  });
}
