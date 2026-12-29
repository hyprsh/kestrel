import { goTo } from "./test/goTo";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { App } from "./App";
import { server } from "./test/server";
import { themeScript } from "./components/themeScript";
import { getMe } from "@contract/auth.ts";
import { getSystem } from "@contract/system.ts";
import { on } from "./test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

beforeEach(() => {
  localStorage.clear();
  // chrome-ok: the dark class on <html> is the theme behaviour
  document.documentElement.classList.remove("dark");
});

describe("the app with its own client", () => {
  it("asks for the session once, however many components use it", async () => {
    let asked = 0;
    server.use(
      on(getMe, ({ response }) => {
        asked++;
        return response(200).json({
          username: "admin",
          role: "admin",
          method: "session",
          proxy_user: null,
          from_config_file: false,
        });
      }),
    );
    render(<App />);
    await screen.findByRole("navigation");
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Library" }),
    ).toBeInTheDocument();
    expect(asked).toBe(1);
  });
});

describe("the empty shell", () => {
  it("shows the top bar, with every other screen under More", async () => {
    renderApp();
    const bar = await screen.findByRole("navigation");
    for (const name of ["Home", "Library", "Activity"])
      expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "More" }));
    for (const name of ["Upcoming", "Log", "Settings"])
      expect(await screen.findByRole("menuitem", { name })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("main")).toHaveTextContent(/downloading/i),
    ); // Overview is the home screen
  });

  it("switches the screen title when a tab is chosen", async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Library" }),
    ).toBeInTheDocument();
  });

  it("goes back Home from the Home tab, which is then the current page", async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const logo = screen.getByRole("button", { name: "Home" });
    expect(logo).not.toHaveAttribute("aria-current");
    await userEvent.click(logo);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Home" }),
    ).toBeInTheDocument();
    expect(logo).toHaveAttribute("aria-current", "page");
    await waitFor(() =>
      expect(screen.getByRole("main")).toHaveTextContent(/downloading/i),
    );
  });

  it("shows Health under More, linking to Health, and not the version until it is open", async () => {
    server.use(
      on(getSystem, ({ response }) =>
        response(200).json({
          version: "9.9.9",
          commit: "",
          api_major: 2,
          base_url: "",
        }),
      ),
    );
    renderApp();
    await screen.findByRole("navigation");
    expect(screen.queryByText(/9\.9\.9/)).not.toBeInTheDocument();
    await goTo("Health");
    expect(location.pathname).toBe("/health");
  });

  it("says so when the server cannot be reached", async () => {
    server.use(on(getSystem, () => HttpResponse.error()));
    renderApp();
    expect(
      await within(await screen.findByRole("navigation")).findByRole("button", {
        name: "More, Offline",
      }),
    ).toBeInTheDocument();
  });
});

/** A theme's radio item in the More menu, which this opens. */
async function themeRadio(name: string) {
  const bar = await screen.findByRole("navigation");
  await userEvent.click(within(bar).getByRole("button", { name: /^More/ }));
  return screen.findByRole("menuitemradio", { name });
}

describe("light and dark mode", () => {
  it("toggles the dark class and remembers the choice", async () => {
    const { unmount } = renderApp();
    await userEvent.click(await themeRadio("Dark"));
    // chrome-ok: the dark class on <html> is the theme behaviour
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("kestrel.theme")).toBe("dark");

    unmount();
    // chrome-ok: the dark class on <html> is the theme behaviour
    document.documentElement.classList.remove("dark");
    // A reload: the pre-paint script vite injects into index.html applies the stored choice before React runs.
    new Function(themeScript("kestrel.theme"))();
    // chrome-ok: the dark class on <html> is the theme behaviour
    expect(document.documentElement).toHaveClass("dark"); // restored from storage
    renderApp();
    expect(await themeRadio("Dark")).toBeChecked();
  });

  it("keeps the command menu's Switch Theme in step with the More menu", async () => {
    renderApp();
    expect(await themeRadio("System")).toBeChecked();
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Meta>}k{/Meta}");
    await userEvent.click(
      await screen.findByRole("option", { name: /Switch Theme/ }),
    );
    expect(await themeRadio("Light")).toBeChecked();
    expect(localStorage.getItem("kestrel.theme")).toBe("light");
  });
});
