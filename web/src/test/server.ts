import { FetchInterceptor } from "@mswjs/interceptors/fetch/web";
import { defineNetwork, InterceptorSource } from "msw/experimental";
import { handlers } from "./handlers";

// `setupServer` from msw/node hooks Node's sockets, which Bun's fetch does not use, so patch `fetch` itself
// (https://github.com/mswjs/msw/issues/2812).
// The cast: msw types its interceptors from the Node build, whose private fields differ from the web build's.
const interceptors = [
  new FetchInterceptor(),
] as unknown as ConstructorParameters<
  typeof InterceptorSource
>[0]["interceptors"];
const network = defineNetwork({
  sources: [new InterceptorSource({ interceptors })],
  handlers,
  context: { quiet: true },
});

export const server = {
  async listen(options: { onUnhandledFrame: "error" }) {
    network.configure(options);
    await network.enable();
  },
  close: () => network.disable(),
  use: network.use.bind(network),
  resetHandlers: network.resetHandlers.bind(network),
};
