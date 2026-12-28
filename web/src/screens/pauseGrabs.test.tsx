import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import {
  settingsDefaults,
  settingsHandlers,
  type Patched,
} from "../test/settings";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

describe("Automatic Grabs", () => {
  it("is a switch that applies at once, the inverse of Pause Grabs", async () => {
    const patched: Patched = [];
    server.use(
      ...settingsHandlers(settingsDefaults(), (...sent) => patched.push(sent)),
    );
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(
      await screen.findByRole("link", { name: "Downloads" }),
    );
    const section = await screen.findByRole("region", {
      name: "Automatic Grabs",
    });
    const toggle = await within(section).findByRole("switch", {
      name: "Grab automatically",
    });
    expect(toggle).toBeChecked();

    await userEvent.click(toggle);

    await waitFor(() =>
      expect(patched).toEqual([["pause-grabs", { paused: true }]]),
    );
    await waitFor(() =>
      expect(
        within(section).getByRole("switch", { name: "Grab automatically" }),
      ).not.toBeChecked(),
    );
  });
});
