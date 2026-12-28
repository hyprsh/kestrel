import * as contract from "../api/contract/requests.ts";
import { handle, type Handler } from "../api/router.ts";
import type { ConfigFile } from "../settings/config-file.ts";
import type { Requests } from "./requests.ts";
import type { SiloSettingsStore } from "./settings.ts";

export function requestHandlers({
  requests,
  silo,
  configFile,
}: {
  requests: Requests;
  silo: SiloSettingsStore;
  configFile: ConfigFile;
}): Handler[] {
  const siloView = () => ({
    ...silo.get(),
    from_config_file: configFile.declares("silo"),
  });
  return [
    handle(contract.createRequest, async (context) => {
      const { body } = context;
      const watchAhead =
        body.watch_ahead ?? (body.source === "silo" && silo.get().watch_ahead);
      const { request, created } = await requests.submit(body, watchAhead);
      if (!created) context.status = 200;
      return request;
    }),
    handle(contract.listRequests, ({ query }) => {
      // Silo's plugin reads its own Requests by id: that is it still asking about them.
      if (query.id?.length) requests.markAsked("silo", query.id);
      return requests.list(query);
    }),
    handle(contract.getRequest, ({ params }) => requests.get(params.id)),
    handle(contract.endRequest, ({ params }) => requests.end(params.id), [
      "request",
      "attention",
    ]),
    handle(contract.getSiloSettings, siloView),
    handle(contract.patchSiloSettings, ({ body }) => {
      configFile.refuse("silo");
      silo.patch(body);
      return siloView();
    }),
  ];
}
