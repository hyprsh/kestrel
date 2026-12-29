// The SPA at a phone's width (below 640px): matchMedia answers for the phone breakpoint, as in responsive.ts.
import { QueryClient } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row } from "../test/library";
import { fakeRequests, oneRequest, request } from "../test/requests";
import { server } from "../test/server";
import { actionBar } from "../test/actionBar";
import { chooseTitleItem } from "../test/titleHeader";
import { on } from "../test/v2";
import { previewCleanup } from "@contract/imports.ts";
import { goTo } from "../test/goTo";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width: 639"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const rows = () => [
  row(1, "Paddington", "Paddington"),
  row(2, "Heat", "Heat", { year: 1995 }),
];

describe("the shell on a phone", () => {
  it("has a tab bar of Home, Library, Search, Activity and More in place of the sidebar", async () => {
    renderApp();
    const tabs = await screen.findByRole("navigation", { name: "Screens" });
    expect(
      within(tabs)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Home", "Library", "Search", "Activity", "More"]);
    expect(within(tabs).getByRole("button", { name: /^Home/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.queryByRole("button", { name: "Collapse sidebar" }),
    ).not.toBeInTheDocument();
  });

  it("opens More with every other screen, the theme switch, the version and its status dot", async () => {
    renderApp();
    await goTo("More");
    expect(location.pathname).toBe("/more");
    const main = screen.getByRole("main");
    for (const name of [
      "Upcoming",
      "Requests",
      "Adopt files",
      "Clean up",
      "Health",
      "Log",
      "Settings",
    ])
      expect(
        within(main).getByRole("button", { name: new RegExp(`^${name}(,|$)`) }),
      ).toBeInTheDocument();
    expect(
      within(main).getByRole("radio", { name: /dark/i }),
    ).toBeInTheDocument();
    expect(await within(main).findByText(/Kestrel \d/)).toBeInTheDocument();
  });

  it("keeps the More tab current on a screen opened from it, and Back returns to More", async () => {
    renderApp();
    await goTo("Log");
    await waitFor(() =>
      expect(screen.getByRole("banner")).toHaveTextContent("Log"),
    );
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    history.back();
    await waitFor(() =>
      expect(screen.getByRole("banner")).toHaveTextContent("More"),
    );
  });

  it("says how Health stands on its row under More, and opens the screen", async () => {
    renderApp();
    await goTo("More");
    await userEvent.click(
      await screen.findByRole("button", { name: /^Health, / }),
    );
    expect(
      await screen.findByRole("region", { name: "Health" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/health");
  });

  it("leaves a manual search behind when the Library tab is tapped", async () => {
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/2/search?version=1");
    renderApp();
    await goTo("Library");
    await waitFor(() => expect(location.pathname).toBe("/library"));
    expect(location.search).toBe("");
  });

  it("looks at every Title from More's Clean up, after one Title's own", async () => {
    const bodies: unknown[] = [];
    server.use(
      on(previewCleanup, async ({ request, response }) => {
        bodies.push(await request.clone().json());
        return response(200).json({ preview_id: "p1", categories: [] });
      }),
    );
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/2");
    renderApp();
    await screen.findByRole("button", { name: "Monitored" });
    await chooseTitleItem(document.body, /clean up/i, "Files");
    await goTo("Clean up");
    await userEvent.click(
      await screen.findByRole("button", { name: /look for unmanaged files/i }),
    );
    await waitFor(() => expect(bodies).toEqual([{}]));
  });

  it("marks the More tab when the server cannot be reached", async () => {
    server.use(http.get("*/api/v2/system", () => HttpResponse.error()));
    renderApp();
    const tabs = await screen.findByRole("navigation", { name: "Screens" });
    expect(
      await within(tabs).findByRole("button", { name: "More, Offline" }),
    ).toBeInTheDocument();
  });

  it("has a Search tab that opens the command menu, with no keyboard shortcut needed", async () => {
    renderApp();
    await goTo("Search");
    expect(
      await screen.findByRole("dialog", { name: /command menu/i }),
    ).toBeInTheDocument();
  });

  it("has the Library screen header hold the name, the actions and the filter with Filter and Sort", async () => {
    fakeLibrary(rows());
    renderApp();
    await goTo("Library");
    const header = await screen.findByRole("banner");
    expect(
      within(header).getByRole("heading", { level: 1, name: "Library" }),
    ).toBeInTheDocument();
    const order = [
      within(header).getByRole("button", { name: "Library actions" }),
      within(header).getByRole("button", { name: "Add Title" }),
      within(header).getByRole("combobox", { name: "Filter the Library" }),
      within(header).getByRole("button", { name: "Filter" }),
      within(header).getByRole("button", { name: "Sort: Newest added" }),
    ];
    for (let i = 1; i < order.length; i++)
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(screen.getAllByRole("banner")).toHaveLength(1);
  });

  it("opens the command menu in Add mode from the Library header's Add Title button", async () => {
    renderApp();
    await goTo("Library");
    await userEvent.click(
      await screen.findByRole("button", { name: "Add Title" }),
    );
    expect(
      await screen.findByRole("dialog", { name: /command menu/i }),
    ).toBeInTheDocument();
  });
});

describe("the Library on a phone", () => {
  const openLibrary = async () => {
    renderApp();
    await goTo("Library");
    return screen.findByRole("listbox", { name: /library/i });
  };

  it("shows the list full width, then a tapped Title full screen, and Back returns to the list", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    expect(
      screen.queryByRole("region", { name: "Paddington" }),
    ).not.toBeInTheDocument(); // no side-by-side pane

    await userEvent.click(
      await within(list).findByRole("option", { name: /heat/i }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Heat" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: "Heat" })).toHaveLength(1); // the artwork's, not a second one
    expect(
      screen.queryByRole("listbox", { name: /library/i }),
    ).not.toBeInTheDocument();
    expect(location.pathname).toBe("/library/2");

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() =>
      expect(
        screen.getByRole("listbox", { name: /library/i }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("heading", { name: "Heat" }),
    ).not.toBeInTheDocument();
    expect(location.pathname).toBe("/library");
  });

  it.each([
    ["Adopt files", "Adopt existing library"],
    ["Clean up", "Clean up Unmanaged files"],
  ])("shows %s once, as its heading", async (row, title) => {
    history.replaceState(null, "", "/");
    renderApp();
    await goTo(row);
    expect(
      await screen.findByRole("heading", { level: 1, name: title }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { name: title })).toHaveLength(1);
  });

  it("goes back to the list with the browser Back", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await userEvent.click(
      await within(list).findByRole("option", { name: /paddington/i }),
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Paddington" }),
    ).toBeInTheDocument();

    history.back();
    await waitFor(() =>
      expect(
        screen.getByRole("listbox", { name: /library/i }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("heading", { name: "Paddington" }),
    ).not.toBeInTheDocument();
  });

  it("takes the phone's Back button away when the phone turns to landscape", async () => {
    let narrow = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      get matches() {
        return narrow && query.includes("max-width: 639");
      },
      media: query,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }));
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/2");
    renderApp();
    await screen.findByRole("button", { name: "Back" });
    // With its Title there, the page and Back are both drawn for it.
    await screen.findByRole("button", { name: "Monitored" });

    narrow = false;
    act(() => listeners.forEach((fn) => fn()));

    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("opens a Title from its address", async () => {
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/2");
    renderApp();
    // The heading is there while the Title loads, and is drawn again over the artwork.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Heat" }),
      ).toBeInTheDocument(),
    );
  });

  it("leads with posters of what was added, which give way to the list while filtering", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    const recent = await screen.findByRole("region", {
      name: "Recently added",
    });
    expect(within(recent).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getAllByRole("option")).toHaveLength(2); // the whole list follows
    await userEvent.type(
      screen.getByRole("combobox", { name: "Filter the Library" }),
      "heat",
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: "Recently added" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps the posters under a sort, and filters the list from a row's link", async () => {
    history.replaceState(null, "", "/library?q=sort%3Aname");
    fakeLibrary([
      row(1, "Paddington", "Paddington", {
        slots: {
          hd: {
            version_id: 1,
            profile: "hd-primary",
            state: "wanted",
            long_missing: false,
          },
        },
      }),
    ]);
    renderApp();
    const wanted = await screen.findByRole("region", { name: /^Wanted/ });
    await userEvent.click(
      within(wanted).getByRole("button", { name: "Open All Wanted" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: /^Wanted/ }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.getByRole("combobox", { name: "Filter the Library" }),
    ).toHaveValue("sort:name is:wanted");
    expect(screen.getByRole("listbox", { name: /library/i })).toHaveFocus();
  });

  it("shows the filter field with icon-only Filter and Sort buttons on one line, and no count line", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await userEvent.type(
      screen.getByRole("combobox", { name: "Filter the Library" }),
      "heat",
    );
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(screen.queryByRole("tab", { name: /^All/ })).not.toBeInTheDocument(); // the states are in the Filter menu
    expect(screen.queryByText(/^1 of \d+/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Filter the Library" }),
    ).toHaveAttribute("placeholder", "Filter titles");
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sort: Newest added" }),
    ).toBeInTheDocument();
  });

  it("shows tick boxes once asked, and the ticked Titles' actions on a bar over the list", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    expect(within(list).queryByRole("checkbox")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Library actions" }),
    );
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Select Titles" }),
    );
    await userEvent.click(
      within(list).getByRole("checkbox", { name: "Select Heat" }),
    );
    const bar = actionBar();
    expect(
      within(bar).getByRole("button", { name: "Search Now" }),
    ).toBeInTheDocument();
    expect(
      within(bar).queryByRole("button", { name: "Unmonitor" }),
    ).not.toBeInTheDocument(); // in More…, so the count and Select All keep their room
    expect(location.pathname).toBe("/library"); // ticking opens no Title
  });
});

describe("a Request on a phone", () => {
  it("opens from its address as its own screen, and Back returns to the list", async () => {
    const items = [
      request({ id: 1, title: "Paddington" }),
      request({ id: 2, title: "Heat" }),
    ];
    fakeRequests(items);
    server.use(oneRequest(items));
    history.replaceState(null, "", "/requests/2");
    renderApp();

    const detail = await screen.findByRole("region", { name: "Request" });
    expect(detail).toHaveTextContent("Heat");
    expect(
      screen.queryByRole("list", { name: "Requests" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      await screen.findByRole("list", { name: "Requests" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/requests");
  });
});
