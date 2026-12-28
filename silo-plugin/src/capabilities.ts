// The three capabilities, as served to Silo and as the tests call them.
import {
  Code,
  ConnectError,
  type ConnectRouter,
  type Interceptor,
} from "@connectrpc/connect";
import { IssueTracker } from "./gen/silo/plugin/v1/issue_tracker_pb.ts";
import { RequestRouter } from "./gen/silo/plugin/v1/request_router_pb.ts";
import { ScanSource } from "./gen/silo/plugin/v1/scan_source_pb.ts";
import { errorText } from "./kestrel.ts";
import { requestRouter } from "./router.ts";
import { scanSource } from "./scansource.ts";
import { issueTracker } from "./tracker.ts";

// Connect sends only "internal error" for anything but its own errors, and Silo
// shows the operator an error's text.
const readableErrors: Interceptor = (next) => async (request) => {
  try {
    return await next(request);
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError(errorText(error), Code.Unknown);
  }
};

export function capabilities(router: ConnectRouter): void {
  const options = { interceptors: [readableErrors] };
  router.service(RequestRouter, requestRouter, options);
  router.service(ScanSource, scanSource, options);
  router.service(IssueTracker, issueTracker, options);
}
