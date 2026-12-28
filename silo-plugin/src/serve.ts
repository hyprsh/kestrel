// The plugin side of hashicorp/go-plugin's gRPC protocol, as far as Silo uses
// it (internal/pluginhost in silo-server): a magic cookie, one handshake line on
// stdout, then plain HTTP/2 on a unix socket with health, broker, controller and
// stdio services beside the plugin's own.
//
// Silo sets neither AutoMTLS nor broker multiplexing. AutoMTLS is refused here
// rather than served in the clear.
import { create } from "@bufbuild/protobuf";
import type { ConnectRouter } from "@connectrpc/connect";
import { connectNodeAdapter } from "@connectrpc/connect-node";
import { rmSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EmptySchema,
  GRPCBroker,
  GRPCController,
  GRPCStdio,
} from "./gen/goplugin/plugin_pb.ts";
import {
  Health,
  HealthCheckResponse_ServingStatus,
} from "./gen/grpc/health/v1/health_pb.ts";

// From the Silo plugin SDK's pkg/pluginsdk/runtime.
const COOKIE_KEY = "SILO_PLUGIN";
const COOKIE_VALUE = "silo-rpc-plugin-v1";
const PROTOCOL_VERSION = 1;

export function serve(services: (router: ConnectRouter) => void): void {
  if (process.env[COOKIE_KEY] !== COOKIE_VALUE) {
    fail(
      "This binary is a Silo plugin. Silo runs it; it is not meant to be run by hand.",
    );
  }
  if (process.env.PLUGIN_CLIENT_CERT) {
    fail("The host asked for AutoMTLS, which this plugin does not support.");
  }

  const socket = join(
    process.env.PLUGIN_UNIX_SOCKET_DIR || tmpdir(),
    `plugin${crypto.randomUUID().slice(0, 12)}`,
  );

  const handler = connectNodeAdapter({
    connect: false,
    grpcWeb: false,
    routes(router) {
      router.service(Health, {
        check: () => ({ status: HealthCheckResponse_ServingStatus.SERVING }),
      });
      // Silo opens this stream to hand over the address of its RuntimeHost.
      // Kestrel calls nothing on it, so the addresses are read and dropped.
      router.service(GRPCBroker, {
        async *startStream(incoming) {
          for await (const _ of incoming);
          yield* [];
        },
      });
      router.service(GRPCController, {
        shutdown: () => {
          // Silo may kill the process as soon as it has the answer, so the
          // socket goes first. On an idle stop it waits two seconds, enough
          // to send the answer and leave.
          removeSocket();
          setTimeout(exit, 20);
          return create(EmptySchema);
        },
      });
      // Nothing is forwarded: the plugin logs to stderr, which Silo reads.
      router.service(GRPCStdio, {
        async *streamStdio(_, context) {
          await new Promise((done) =>
            context.signal.addEventListener("abort", done),
          );
          yield* [];
        },
      });
      services(router);
    },
  });

  const removeSocket = () => rmSync(socket, { force: true });
  const exit = () => {
    removeSocket();
    process.exit(0);
  };

  // As go-plugin does: the host decides when a plugin stops, not Ctrl-C.
  process.on("SIGINT", () => {});

  // Silo sends every call over one connection, and past about 10 MB of answers
  // in flight the default refuses calls. grpc-go has no such cap.
  const server = http2.createServer({ maxSessionMemory: 512 }, handler);
  server.on("error", (error) => fail(`plugin listener: ${error.message}`));
  server.listen(socket, () => {
    const mux = process.env.PLUGIN_MULTIPLEX_GRPC ? "|false" : "";
    process.stdout.write(`1|${PROTOCOL_VERSION}|unix|${socket}|grpc|${mux}\n`);
  });
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
