import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import type { Adoption } from "../api/adoption";
import { getAdoption, listAdoptionRows } from "@contract/adoption.ts";
import { on } from "../test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

function planIs(state: Adoption["state"], needsChoice = 0) {
  server.use(
    on(getAdoption, ({ response }) =>
      response(200).json({
        state,
        progress: { done: 0, total: 0, current: null },
        summary: {
          matched: 3,
          needs_choice: needsChoice,
          skipped: 0,
          duplicate: 0,
          replacement: 0,
          adopting: 0,
        },
        revision: 2,
        error: null,
        scanned_at: null,
        monitor: "all",
        result: null,
      }),
    ),
    on(listAdoptionRows, ({ response }) =>
      response(200).json({
        items: [],
        next_cursor: null,
        total: 0,
        counts: {
          matched: 0,
          needs_choice: 0,
          skipped: 0,
          duplicate: 0,
          replacement: 0,
          adopting: 0,
        },
      }),
    ),
  );
}

describe("A waiting Adoption plan", () => {
  it("is a Needs attention row that links to the Adoption screen", async () => {
    planIs("planned", 2);
    const user = userEvent.setup();
    renderApp();

    const section = await screen.findByRole("region", {
      name: /needs attention/i,
    });
    expect(
      await within(section).findByText(
        "An Adoption plan is waiting for review (2 need a choice)",
      ),
    ).toBeInTheDocument();
    await user.click(
      within(section).getByRole("button", { name: "Review the Adoption Plan" }),
    );

    expect(
      await screen.findByRole("heading", { name: /adopt existing library/i }),
    ).toBeInTheDocument();
  });

  it("leaves out the count of choices when none is left", async () => {
    planIs("planned");
    renderApp();
    expect(
      await screen.findByText("An Adoption plan is waiting for review"),
    ).toBeInTheDocument();
  });

  it("says so while scanning", async () => {
    planIs("scanning");
    renderApp();
    expect(
      await screen.findByText("An Adoption scan is running"),
    ).toBeInTheDocument();
  });

  it("says so while committing", async () => {
    planIs("committing");
    renderApp();
    expect(
      await screen.findByText("An Adoption plan is being committed"),
    ).toBeInTheDocument();
  });

  it("is not in Needs attention when there is no plan", async () => {
    planIs("idle");
    renderApp();
    expect(await screen.findByText("Nothing downloading")).toBeInTheDocument();
    expect(screen.queryByText(/Adoption plan/)).not.toBeInTheDocument();
  });

  it("renames the Settings button and the command menu entry", async () => {
    planIs("planned", 1);
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("link", { name: "Library" }));
    expect(
      await screen.findByRole("button", { name: "Review the Adoption Plan" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /scan for unmanaged files/i }),
    ).not.toBeInTheDocument();

    await user.keyboard("{Control>}k{/Control}");
    expect(
      await screen.findByText("Review the Adoption Plan", {
        selector: "[role=option] *, [role=option]",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Scan for Unmanaged Files"),
    ).not.toBeInTheDocument();
  });

  it('keeps "Scan for Unmanaged Files" when no plan exists', async () => {
    planIs("idle");
    const user = userEvent.setup();
    renderApp();
    await user.click(await screen.findByRole("button", { name: "Settings" }));
    await user.click(await screen.findByRole("link", { name: "Library" }));
    expect(
      await screen.findByRole("button", { name: "Scan for Unmanaged Files" }),
    ).toBeInTheDocument();
  });
});
