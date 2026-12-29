import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { goTo } from "../test/goTo";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const bar = () => screen.findByRole("navigation", { name: "Screens" });

async function openMore() {
  await userEvent.click(
    within(await bar()).getByRole("button", { name: /^More/ }),
  );
  return screen.findByRole("menu", { name: "More" });
}

describe("the desktop's top bar", () => {
  it("has Home, Library and Activity, then Search or add and More", async () => {
    renderApp();
    const names = within(await bar())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual([
      "Kestrel",
      "Home",
      "Library",
      "Activity",
      expect.stringMatching(/^Search or Add/),
      "More",
    ]);
  });

  it("goes to Home from the Kestrel mark", async () => {
    renderApp();
    await goTo("Library");
    await userEvent.click(
      within(await bar()).getByRole("button", { name: "Kestrel" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Home" }),
    ).toBeInTheDocument();
  });

  it("holds every other screen under More, in order, and marks the one shown", async () => {
    renderApp();
    const menu = await openMore();
    const names = within(menu)
      .getAllByRole("menuitem")
      .map((i) => i.textContent);
    expect(names.map((n) => n!.replace(/(Health).*/, "$1"))).toEqual([
      "Upcoming",
      "Requests",
      "Adopt files",
      "Clean up",
      "Free up space",
      "Stats",
      "Health",
      "Log",
      "Settings",
      "Log Out",
    ]);
    await userEvent.click(
      within(menu).getByRole("menuitem", { name: "Stats" }),
    );
    expect(location.pathname).toBe("/stats");
    expect(
      within(await bar()).getByRole("button", { name: /^More/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      within(await openMore()).getByRole("menuitem", { name: "Stats" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("changes and keeps the theme from More", async () => {
    renderApp();
    await userEvent.click(
      within(await openMore()).getByRole("menuitemradio", { name: "Dark" }),
    );
    // chrome-ok: the dark class on <html> is the theme behaviour
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("kestrel.theme")).toBe("dark");
  });

  it("closes More when Ctrl+K opens the command menu", async () => {
    renderApp();
    const nav = await bar();
    await userEvent.click(within(nav).getByRole("button", { name: /^More/ }));
    await screen.findByRole("menu");

    await userEvent.keyboard("{Control>}k{/Control}");

    await screen.findByRole("dialog");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
