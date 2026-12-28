// The desktop's two screens and the address: which Title a page shows, and where "Library" leads.
import { listEvents } from "@contract/events.ts";
import { removeTitle } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row } from "../test/library";
import { openFromLibrary } from "../test/openFromLibrary";
import { server } from "../test/server";
import { openTitleMenu } from "../test/titleHeader";
import { on } from "../test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const rows = () => [row(1, "Paddington", "Paddington"), row(2, "Heat", "Heat")];
const here = () => location.pathname + location.search;
const page = (name: RegExp) => screen.findByRole("region", { name });
const list = () => screen.findByRole("listbox", { name: "Library" });
const crumb = () => screen.getByRole("link", { name: "Library" });

/** Opens `name` from the command menu, wherever the app is. */
async function jumpTo(name: string) {
  await userEvent.keyboard("{Control>}k{/Control}");
  const menu = await screen.findByRole("dialog");
  await userEvent.keyboard(name);
  await userEvent.click(
    await within(menu).findByRole("option", { name: new RegExp(name, "i") }),
  );
}

beforeEach(() => {
  history.replaceState(null, "", "/");
  server.use(
    on(listEvents, ({ response }) => response(200).json({ items: [] })),
  );
});

describe("a Title's page and its address", () => {
  it("says so for a Title that is not in the Library, instead of showing another", async () => {
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/99");
    renderApp();
    expect(
      await screen.findByText("This Title is not in the Library."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Paddington" })).toBeNull();
    expect(here()).toBe("/library/99");
    await userEvent.click(crumb());
    await list();
    expect(here()).toBe("/library");
  });

  it("keeps the Title of the address when the filter leaves it out, and focuses its page", async () => {
    fakeLibrary(rows());
    history.replaceState(null, "", "/library/2?q=paddington");
    renderApp();
    const heat = await page(/heat/i);
    expect(
      screen.getByRole("heading", { level: 1, name: "Heat" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(heat).toHaveFocus());
  });

  it("scrolls the list back to where it was", async () => {
    fakeLibrary(rows());
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const scroller = async () => (await list()).closest(".overflow-auto")!;
    const before = await scroller();
    before.scrollTop = 300;
    fireEvent.scroll(before);
    await userEvent.click(
      await within(await list()).findByRole("option", { name: /heat/i }),
    );
    await page(/heat/i);
    await userEvent.keyboard("{Escape}");
    await waitFor(async () => expect((await scroller()).scrollTop).toBe(300));
  });

  it("goes back to the list once its Title is removed", async () => {
    let items = rows();
    fakeLibrary(items);
    server.use(
      on(removeTitle, ({ response }) => {
        items.splice(1, 1);
        return response(204).empty();
      }),
    );
    renderApp();
    await openFromLibrary(/heat/i);
    const menu = await openTitleMenu(await page(/heat/i));
    await userEvent.click(
      within(menu).getByRole("menuitem", { name: "Remove Title…" }),
    );
    await userEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Remove Title" }),
      ).getByRole("button", { name: "Remove" }),
    );
    await list();
    await waitFor(() => expect(here()).toBe("/library"));
  });

  it("goes to the list from the breadcrumb, also when another screen opened the Title", async () => {
    fakeLibrary(rows());
    renderApp();
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    await jumpTo("Heat");
    await page(/heat/i);
    await userEvent.click(crumb());
    await list();
    expect(here()).toBe("/library");
  });

  it("goes to the list from the breadcrumb after a jump from one Title to another", async () => {
    fakeLibrary(rows());
    renderApp();
    await openFromLibrary(/paddington/i);
    await page(/paddington/i);
    await jumpTo("Heat");
    const heat = await page(/heat/i);
    await waitFor(() => expect(heat).toHaveFocus());
    await userEvent.click(crumb());
    await list();
    expect(here()).toBe("/library");
  });

  it("shows the list when the command menu goes to the Library after a Title was open", async () => {
    fakeLibrary(rows());
    renderApp();
    await openFromLibrary(/heat/i);
    await page(/heat/i);
    await userEvent.click(screen.getByRole("button", { name: "Overview" }));
    await screen.findByRole("heading", { level: 1, name: "Overview" });
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("option", {
        name: /^Library/,
      }),
    );
    await list();
    expect(here()).toBe("/library");
  });
});
