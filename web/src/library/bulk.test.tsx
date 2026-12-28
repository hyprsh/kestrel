import { on } from "../test/v2";
import { bulkTitles } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import type { Body, Reply } from "@contract/route.ts";
import { fakeLibrary, row } from "../test/library";
import { server } from "../test/server";
import { findToast } from "../test/toasts";
import { actionBar, queryActionBar, runQuiet } from "../test/actionBar";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const rows = () => [
  row(1, "Paddington", "Paddington", {
    size: 6 * 1024 ** 3,
    slots: {
      hd: {
        version_id: 11,
        profile: "hd-primary",
        state: "filled",
        long_missing: false,
      },
      uhd: {
        version_id: 12,
        profile: "4k-primary",
        state: "wanted",
        long_missing: false,
      },
    },
  }),
  row(2, "Heat", "Heat", { year: 1995, size: 4 * 1024 ** 3 }),
  row(3, "Zodiac", "Zodiac", { year: 2007 }),
  row(4, "Breaking Bad", "Breaking Bad", { kind: "series" }),
];

async function openLibrary() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  const list = await screen.findByRole("listbox", { name: /library/i });
  await within(list).findAllByRole("option");
  // The list takes focus in the same effects that start listening for keys: a key pressed before them is lost.
  await waitFor(() => expect(list).toHaveFocus());
  return list;
}

const box = (name: string) =>
  screen.getByRole("checkbox", { name: `Select ${name}` });

describe("selecting Titles in the Library", () => {
  it("ticks the Title under the cursor with x and clears the selection with Escape", async () => {
    fakeLibrary(rows());
    await openLibrary();

    await userEvent.keyboard("x");
    await userEvent.keyboard("j");
    await userEvent.keyboard("j");
    await userEvent.keyboard("x");

    expect(actionBar()).toHaveTextContent("2 selected");
    expect(box("Paddington")).toBeChecked();
    expect(box("Heat")).not.toBeChecked();
    expect(box("Zodiac")).toBeChecked();

    await userEvent.keyboard("x"); // x again unticks
    expect(actionBar()).toHaveTextContent("1 selected");

    await userEvent.keyboard("{Escape}");
    expect(queryActionBar()).not.toBeInTheDocument();
    expect(box("Zodiac")).not.toBeChecked(); // the boxes stay, empty
  });

  it("shows the actions on a bar over the list while Titles are ticked", async () => {
    fakeLibrary(rows());
    await openLibrary();
    await userEvent.click(box("Heat"));
    expect(actionBar()).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Clear Selection" }),
    );
    expect(queryActionBar()).not.toBeInTheDocument();
  });

  it("ticks a range with shift-click without moving the cursor", async () => {
    fakeLibrary(rows());
    await openLibrary();
    const user = userEvent.setup();

    await user.click(box("Heat"));
    await user.keyboard("{Shift>}");
    await user.click(box("Breaking Bad"));
    await user.keyboard("{/Shift}");

    expect(actionBar()).toHaveTextContent("3 selected");
    expect(box("Paddington")).not.toBeChecked();
    expect(box("Zodiac")).toBeChecked();
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent(
      "Paddington",
    );
  });

  it("selects all the Titles the filter shows, and only those", async () => {
    fakeLibrary(rows());
    await openLibrary();
    const filter = screen.getByRole("combobox", { name: "Filter the Library" });
    await userEvent.type(filter, "kind:movie");
    await userEvent.click(box("Heat"));

    await runQuiet(actionBar(), "Select All 3");

    expect(actionBar()).toHaveTextContent("3 selected");
    await userEvent.clear(filter);
    expect(box("Breaking Bad")).not.toBeChecked();
    expect(actionBar()).toHaveTextContent("3 selected");
  });
});

type Outcome = Reply<typeof bulkTitles>["items"][number];
type Bulk = Body<typeof bulkTitles>;

/** Answers POST /titles/bulk with `answer` and records the bodies sent. */
function fakeBulk(answer: (body: Bulk) => Outcome[]) {
  const sent: Bulk[] = [];
  server.use(
    on(bulkTitles, async ({ request, response }) => {
      const body = await request.clone().json();
      sent.push(body);
      return response(200).json({ items: answer(body) });
    }),
  );
  return sent;
}

const changed = (id: number): Outcome => ({
  title_id: id,
  outcome: "changed",
  reason: null,
  message: null,
});
const skipped = (
  id: number,
  reason: Outcome["reason"],
  message: string,
): Outcome => ({ title_id: id, outcome: "skipped", reason, message });

/** Opens the Library with the named Titles ticked and returns the bar of their actions. */
async function withTicked(...names: string[]) {
  await openLibrary();
  for (const n of names) await userEvent.click(box(n));
  return actionBar();
}

/** Runs an action of the bar: one of its buttons (a quiet one too), or an item of its ⋯ menu. */
async function choose(bar: HTMLElement, name: string) {
  const button = within(bar).queryByRole("button", { name });
  if (button) return userEvent.click(button);
  if (name === "Unmonitor") return runQuiet(bar, name);
  await userEvent.click(
    within(bar).getByRole("button", {
      name: "More actions for the selected Titles",
    }),
  );
  await userEvent.click(screen.getByRole("menuitem", { name }));
}

describe("changing the ticked Titles together", () => {
  it("unmonitors them in one call and says what changed", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk((b) => b.title_ids.map(changed));
    const pane = await withTicked("Paddington", "Breaking Bad");

    await choose(pane, "Unmonitor");

    expect(await findToast("Unmonitor: 2 changed")).toBeInTheDocument();
    expect(sent).toEqual([
      { action: "monitor", monitored: false, title_ids: [1, 4] },
    ]);
  });

  it("monitors them with a mode for the Series and says which were already monitored", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk(({ title_ids: [movie, series] }) => [
      changed(movie),
      skipped(series, "unchanged", "Already as asked"),
    ]);
    const pane = await withTicked("Paddington", "Breaking Bad");

    await choose(pane, "Monitor…");
    const dialog = screen.getByRole("dialog", { name: "Monitor" });
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Series monitor" }),
      "Future episodes",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Apply" }),
    );

    expect(
      await findToast("Monitor: 1 changed; 1 already as asked"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        action: "monitor",
        monitored: true,
        series_monitor: "future",
        title_ids: [1, 4],
      },
    ]);
  });

  it("monitors Movies at once: there is no mode to pick", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk((b) => b.title_ids.map(changed));
    const pane = await withTicked("Paddington", "Heat");

    await choose(pane, "Monitor");

    expect(await findToast("Monitor: 2 changed")).toBeInTheDocument();
    expect(sent).toEqual([
      { action: "monitor", monitored: true, title_ids: [1, 2] },
    ]);
  });

  it("switches the Profile of one Version and counts the Titles without a Version there", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk(({ title_ids: [first, ...rest] }) => [
      changed(first),
      ...rest.map((id) => skipped(id, "no_version", "Has no 4K Version")),
    ]);
    const pane = await withTicked("Paddington", "Heat", "Zodiac");

    await choose(pane, "Switch Profile…");
    const form = screen.getByRole("dialog", { name: "Switch Profile" });
    await userEvent.selectOptions(
      within(form).getByRole("combobox", { name: "Version" }),
      "4K",
    );
    await userEvent.selectOptions(
      await within(form).findByRole("combobox", { name: "Profile" }),
      "4K",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Apply" }));

    expect(
      await findToast("Switch Profile: 1 changed; 2 have no 4K Version"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        action: "switch_profile",
        resolution: "uhd",
        profile_key: "4k-primary",
        title_ids: [1, 2, 3],
      },
    ]);
  });

  it("adds a missing Version under the default Profile and counts the Titles that have it", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk(({ title_ids: [first, ...rest] }) => [
      skipped(first, "slot_taken", "Already has an HD Version"),
      ...rest.map(changed),
    ]);
    const pane = await withTicked("Paddington", "Heat");

    await choose(pane, "Add Version…");
    const form = screen.getByRole("dialog", { name: "Add Version" });
    expect(
      await within(form).findByRole("combobox", { name: "Profile" }),
    ).toHaveDisplayValue("HD");
    await userEvent.click(within(form).getByRole("button", { name: "Apply" }));

    expect(
      await findToast("Add Version: 1 changed; 1 already has an HD Version"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        action: "add_version",
        resolution: "hd",
        profile_key: "hd-primary",
        title_ids: [1, 2],
      },
    ]);
  });

  it("removes a Version, keeping files unless asked", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk((b) => b.title_ids.map(changed));
    const pane = await withTicked("Paddington", "Heat");

    await choose(pane, "Remove Version…");
    const form = screen.getByRole("alertdialog", { name: "Remove Version" });
    await userEvent.selectOptions(
      within(form).getByRole("combobox", { name: "Version" }),
      "4K",
    );
    expect(
      within(form).getByRole("checkbox", { name: "Also delete files" }),
    ).not.toBeChecked();
    await userEvent.click(within(form).getByRole("button", { name: "Remove" }));

    expect(await findToast("Remove Version: 2 changed")).toBeInTheDocument();
    expect(sent).toEqual([
      {
        action: "remove_version",
        resolution: "uhd",
        delete_files: false,
        title_ids: [1, 2],
      },
    ]);
  });

  it("removes them from the Library after saying how many and how much is on disk", async () => {
    fakeLibrary(rows());
    const sent = fakeBulk((b) => b.title_ids.map(changed));
    const pane = await withTicked("Paddington", "Heat");

    await choose(pane, "Remove from Library…");
    const confirm = screen.getByRole("alertdialog", { name: "Remove Titles" });
    expect(confirm).toHaveTextContent(
      "Remove 2 Titles from the Library, with 10 GB of files.",
    );
    await userEvent.click(
      within(confirm).getByRole("checkbox", { name: "Also delete files" }),
    );
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Remove" }),
    );

    expect(
      await findToast("Remove from Library: 2 changed"),
    ).toBeInTheDocument();
    expect(sent).toEqual([
      { action: "remove", delete_files: true, title_ids: [1, 2] },
    ]);
  });

  it("says why the call failed", async () => {
    fakeLibrary(rows());
    server.use(
      on(bulkTitles, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "unprocessable entity",
            status: 422,
            code: "invalid",
            detail: "That Profile is disabled",
          },
          { status: 422 },
        ),
      ),
    );
    const pane = await withTicked("Heat");

    await choose(pane, "Search Now");

    expect(
      await findToast("Search now failed: That Profile is disabled"),
    ).toBeInTheDocument();
  });

  it("says why Remove Version and Remove from Library failed, and closes the dialog on confirm", async () => {
    fakeLibrary(rows());
    server.use(
      on(bulkTitles, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "internal",
            status: 500,
            code: "internal",
            detail: "database locked",
          },
          { status: 500 },
        ),
      ),
    );
    const pane = await withTicked("Paddington", "Heat");

    await choose(pane, "Remove Version…");
    await userEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Remove Version" }),
      ).getByRole("button", { name: "Remove" }),
    );
    expect(
      await findToast("Remove Version failed: database locked"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    await choose(pane, "Remove from Library…");
    await userEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Remove Titles" }),
      ).getByRole("button", { name: "Remove" }),
    );
    expect(
      await findToast("Remove from Library failed: database locked"),
    ).toBeInTheDocument();
  });

  it("warns, rather than only announcing, when a bulk Search could not start for some Titles", async () => {
    fakeLibrary(rows());
    fakeBulk(({ title_ids: [first, ...rest] }) => [
      changed(first),
      ...rest.map((id) => skipped(id, "nothing_wanted", "Nothing Wanted")),
    ]);
    const pane = await withTicked("Heat", "Zodiac");

    await choose(pane, "Search Now");

    const toast = await findToast(
      "Search started for 1 Title; 1 has nothing Wanted",
    );
    expect(toast.closest("li")).toHaveTextContent(/^Warning/);
  });

  it.each([
    ["Search Now", "Search Now", { action: "search" }],
    ["Refresh Metadata", "Refresh metadata", { action: "refresh" }],
    ["Freeze Metadata", "Freeze metadata", { action: "freeze", frozen: true }],
    [
      "Unfreeze Metadata",
      "Unfreeze metadata",
      { action: "freeze", frozen: false },
    ],
  ])("runs %s at once", async (menuLabel, label, body) => {
    fakeLibrary(rows());
    const sent = fakeBulk((b) => b.title_ids.map(changed));
    const pane = await withTicked("Heat", "Zodiac");

    await choose(pane, menuLabel);

    expect(
      await findToast(
        label === "Search Now"
          ? "Search started for 2 Titles"
          : `${label}: 2 changed`,
      ),
    ).toBeInTheDocument();
    expect(sent).toEqual([{ ...body, title_ids: [2, 3] }] as typeof sent);
  });
});
