import * as matchers from "@testing-library/jest-dom/matchers";
import { Toast } from "../components/Toast";
import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect } from "bun:test";
import { resetQueue } from "./queue";
import { server } from "./server";

expect.extend(matchers);

// Lazy-loaded screens can take >1 s on their first dynamic import under full parallel load.
configure({ asyncUtilTimeout: 5000 });

// Unhandled requests fail the test: every call the SPA makes needs a handler typed from the spec.
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  cleanup();
  Toast.clear(); // a Toast from one test must not show in the next
  server.resetHandlers();
  resetQueue();
  sessionStorage.clear();
  localStorage.clear(); // remembered UI state (open seasons, theme) must not leak into the next test
  history.replaceState(null, "", "/"); // nor the screen and filter in the address bar
});
afterAll(() => server.close());
