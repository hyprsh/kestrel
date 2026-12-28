import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { findToast, toastRegion } from "../test/toasts";
import { patchUpdatesSettings } from "@contract/updates.ts";
import { on } from "../test/v2";

async function openSwitch() {
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Settings" }),
  );
  await userEvent.click(await screen.findByRole("link", { name: "General" }));
  return screen.findByRole("switch", { name: "Check GitHub daily" });
}

describe("the update-check switch", () => {
  it("says in a Toast why it could not save, and is not silent", async () => {
    server.use(
      on(patchUpdatesSettings, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "disk full",
          },
          { status: 500 },
        ),
      ),
    );
    await userEvent.click(await openSwitch());

    expect(
      await findToast("Could not save the update check: disk full"),
    ).toBeInTheDocument();
  });

  it("shows its effect in place, so a save is not a Toast", async () => {
    let saved = 0;
    server.use(
      on(patchUpdatesSettings, ({ response }) => {
        saved++;
        return response(200).json({
          check_github_updates: false,
          from_config_file: false,
        });
      }),
    );
    await userEvent.click(await openSwitch());

    await expect.poll(() => saved).toBe(1);
    expect(
      within(await toastRegion()).queryByRole("listitem"),
    ).not.toBeInTheDocument();
  });
});
