import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { dismissAttention, getAttention } from "@contract/health.ts";
import { on } from "../test/v2";
import type { AttentionRow as Row } from "../api/attention";
import { testPluginInstance, updatePluginInstance } from "@contract/plugins.ts";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const subject = {
  title_id: null,
  version_id: null,
  grab_id: null,
  plugin_instance_id: null,
};

const sabRow = (over: Partial<Row> = {}): Row => ({
  id: "health-1",
  severity: "blocking",
  kind: "download_client_unreachable",
  subject: { ...subject, plugin_instance_id: 3 },
  message: "SABnzbd is unreachable: connection refused",
  since: "2026-10-18T09:00:00Z",
  count: 1,
  actions: [
    {
      key: "test",
      label: "Test",
      method: "POST",
      path: "/plugin-instances/3/test",
      body: null,
      confirm: null,
    },
    {
      key: "open",
      label: "Open in Settings",
      method: "GET",
      path: "/settings/download-client",
      body: null,
      confirm: null,
    },
  ],
  ...over,
});

const exdevRow = (over: Partial<Row> = {}): Row => ({
  id: "health-2",
  severity: "warning",
  kind: "exdev",
  subject,
  message: "Imports into /data/media/movies copy instead of moving",
  since: "2026-10-18T09:30:00Z",
  count: 2,
  actions: [
    {
      key: "dismiss",
      label: "Dismiss",
      method: "POST",
      path: "/attention/health-2/dismiss",
      body: null,
      confirm: null,
    },
  ],
  ...over,
});

function fakeAttention(rows: Row[]) {
  const state = {
    rows,
    calls: [] as string[],
    bodies: [] as unknown[],
    // What a Test answers; a passing one clears the row it was run from, as the server does.
    clears: true,
    test: {
      ok: false,
      code: "unavailable",
      message: "SABnzbd did not answer",
    } as { ok: boolean; code: string | null; message: string },
  };
  server.use(
    on(getAttention, ({ response }) =>
      response(200).json({
        count: state.rows.length,
        severity: state.rows.length === 0 ? null : state.rows[0].severity,
        rows: state.rows,
        long_missing: { count: 0, items: [] },
        originals: { count: 0, items: [] },
      }),
    ),
    on(dismissAttention, ({ params, response }) => {
      state.calls.push(`POST dismiss ${params.id}`);
      state.rows = state.rows.filter((r) => r.id !== params.id);
      return response(204).empty();
    }),
    on(testPluginInstance, ({ params, response }) => {
      state.calls.push(`POST test ${params.id}`);
      if (state.test.ok && state.clears)
        state.rows = state.rows.filter(
          (r) =>
            !r.actions.some(
              (a) => a.path === `/plugin-instances/${params.id}/test`,
            ),
        );
      return response(200).json({
        latency_ms: 5,
        version: null,
        ...state.test,
      });
    }),
    on(updatePluginInstance, async ({ params, request, response }) => {
      state.calls.push(`PATCH instance ${params.id}`);
      state.bodies.push(await request.clone().json());
      return response(200).json({
        id: Number(params.id),
        contract: "indexer.v1",
        plugin_id: "newznab",
        name: "Alpha",
        enabled: false,
        priority: 1,
        config: {},
        secrets_set: [],
        from_config_file: false,
        enabled_declared: false,
        last_check: null,
      });
    }),
  );
  return state;
}

const sectionOf = async (name: RegExp) => screen.findByRole("region", { name });

describe("Needs attention", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists the rows in the order the server sent them, Blocking first, with their messages", async () => {
    fakeAttention([sabRow(), exdevRow()]);
    renderApp();

    const section = await sectionOf(/needs attention/i);
    const rows = await within(section).findAllByRole("listitem");

    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(
      "SABnzbd is unreachable: connection refused",
    );
    expect(
      within(rows[0]).getByRole("img", { name: "Blocking" }),
    ).toBeInTheDocument(); // a slim line: the severity is its icon
    expect(rows[1]).toHaveTextContent(
      "Imports into /data/media/movies copy instead of moving",
    );
    expect(
      within(rows[1]).getByRole("img", { name: "Warning" }),
    ).toBeInTheDocument();
  });

  it("says so when nothing needs attention", async () => {
    fakeAttention([]);
    renderApp();

    // Nothing to attend to, so there is no such section at all.
    await screen.findByText("Nothing downloading");
    expect(
      screen.queryByRole("region", { name: /needs attention/i }),
    ).not.toBeInTheDocument();
  });

  it("shows five rows with the count in the heading, and expands in place to the rest", async () => {
    const warnings = Array.from({ length: 7 }, (_, i) =>
      exdevRow({ id: `w${i + 1}`, message: `Warning ${i + 1}` }),
    );
    fakeAttention(warnings);
    renderApp();

    await screen.findByText("Warning 1");
    const section = screen.getByRole("region", { name: "Needs attention · 7" });
    const messages = () =>
      within(section)
        .getAllByRole("listitem")
        .map((r) => r.textContent);
    expect(messages()).toEqual(
      [1, 2, 3, 4, 5].map((n) => expect.stringContaining(`Warning ${n}`)),
    );

    const more = within(section).getByRole("button", { name: "View All 7" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(messages()).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => expect.stringContaining(`Warning ${n}`)),
    );

    await userEvent.click(
      within(section).getByRole("button", { name: "Show Fewer" }),
    );
    expect(messages()).toHaveLength(5);
  });

  it("always shows every Blocking row, even beyond five", async () => {
    const blocking = Array.from({ length: 6 }, (_, i) =>
      sabRow({ id: `b${i + 1}`, message: `Blocking ${i + 1}` }),
    );
    fakeAttention([...blocking, exdevRow({ message: "A warning" })]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: "Needs attention · 7",
    });
    const messages = within(section)
      .getAllByRole("listitem")
      .map((r) => r.textContent);
    expect(messages).toEqual(
      [1, 2, 3, 4, 5, 6].map((n) => expect.stringContaining(`Blocking ${n}`)),
    );
    expect(
      within(section).getByRole("button", { name: "View All 7" }),
    ).toBeInTheDocument();
  });

  it('has no "View All" when every row is showing', async () => {
    fakeAttention([sabRow(), exdevRow()]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: "Needs attention · 2",
    });
    expect(
      within(section).queryByRole("button", { name: /view all/i }),
    ).not.toBeInTheDocument();
  });

  it("draws whatever actions the server built, the first as a button and the rest in a menu, whatever the kind of row", async () => {
    fakeAttention([
      exdevRow({
        kind: "a_kind_the_spa_has_never_heard_of",
        actions: [
          {
            key: "frobnicate",
            label: "Frobnicate",
            method: "POST",
            path: "/attention/health-2/dismiss",
            body: null,
            confirm: null,
          },
          {
            key: "peek",
            label: "Take a look",
            method: "GET",
            path: "/settings/indexers",
            body: null,
            confirm: null,
          },
        ],
      }),
    ]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );

    expect(
      within(row).getByRole("button", { name: "Frobnicate" }),
    ).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "Take a look" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole("button", { name: "More Actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Take a look" }),
    ).toBeInTheDocument();
  });

  it("has no menu when a row has one action", async () => {
    fakeAttention([exdevRow()]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );

    expect(
      within(row).getByRole("button", { name: "Dismiss" }),
    ).toBeInTheDocument();
    expect(
      within(row).queryByRole("button", { name: "More Actions" }),
    ).not.toBeInTheDocument();
  });

  it("runs an API action from the row and shows what came back", async () => {
    const state = fakeAttention([sabRow()]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );
    await userEvent.click(within(row).getByRole("button", { name: "Test" }));

    expect(
      await within(row).findByText("Test failed: SABnzbd did not answer"),
    ).toBeInTheDocument();
    expect(state.calls).toEqual(["POST test 3"]);
  });

  it("says a failing Test failed, in an error note with the message", async () => {
    fakeAttention([sabRow()]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );
    await userEvent.click(within(row).getByRole("button", { name: "Test" }));

    expect(await within(row).findByRole("alert")).toHaveTextContent(
      "Test failed: SABnzbd did not answer",
    );
    expect(
      within(row).getByRole("img", { name: "Blocking" }),
    ).toBeInTheDocument();
  });

  it("acknowledges a passing Test with a toast, and the row it cleared goes", async () => {
    const state = fakeAttention([sabRow(), exdevRow()]);
    state.test = { ok: true, code: null, message: "SABnzbd 4.5.1" };
    renderApp();

    const section = await sectionOf(/needs attention/i);
    const row = (await within(section).findAllByRole("listitem"))[0];
    await userEvent.click(within(row).getByRole("button", { name: "Test" }));

    expect(
      await screen.findByText("Test passed: SABnzbd 4.5.1"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("SABnzbd is unreachable: connection refused"),
    ).not.toBeInTheDocument();
  });

  it("sends the body an action carries", async () => {
    const state = fakeAttention([
      sabRow({
        kind: "indexer_failing",
        severity: "warning",
        message: "Alpha rejected its credentials",
        actions: [
          {
            key: "disable",
            label: "Disable",
            method: "PATCH",
            path: "/plugin-instances/11",
            body: { enabled: false },
            confirm: null,
          },
        ],
      }),
    ]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );
    await userEvent.click(within(row).getByRole("button", { name: "Disable" }));

    await vi.waitFor(() => expect(state.calls).toEqual(["PATCH instance 11"]));
    expect(state.bodies).toEqual([{ enabled: false }]);
  });

  it("opens Settings at the section when the action is a GET", async () => {
    fakeAttention([sabRow()]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );
    await userEvent.click(
      within(row).getByRole("button", { name: "More Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Open in Settings" }),
    );

    expect(
      await screen.findByRole("region", { name: "Download client" }),
    ).toBeInTheDocument();
  });

  it("opens the Log filtered to a row", async () => {
    const log = {
      key: "log",
      label: "Show in the Log",
      method: "GET" as const,
      path: "/log?q=kind:health_raised,health_cleared",
      body: null,
      confirm: null,
    };
    fakeAttention([sabRow({ actions: [log] })]);
    renderApp();

    const row = await within(await sectionOf(/needs attention/i)).findByRole(
      "listitem",
    );
    await userEvent.click(
      within(row).getByRole("button", { name: "Show in the Log" }),
    );

    expect(
      await screen.findByRole("combobox", { name: "Filter the Log" }),
    ).toHaveValue("kind:health_raised,health_cleared");
  });

  it("dismisses a one-off warning and the row goes away", async () => {
    const state = fakeAttention([exdevRow()]);
    renderApp();

    const section = await sectionOf(/needs attention/i);
    await userEvent.click(
      await within(section).findByRole("button", { name: "Dismiss" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: /needs attention/i }),
      ).not.toBeInTheDocument(),
    );
    expect(state.calls).toEqual(["POST dismiss health-2"]);
  });

  const confirmRow = () =>
    exdevRow({
      actions: [
        {
          key: "dismiss",
          label: "Dismiss",
          method: "POST",
          path: "/attention/health-2/dismiss",
          body: null,
          confirm: "Hide this warning?",
        },
      ],
    });

  it("asks in a dialog before an action that wants confirmation, and does nothing when cancelled", async () => {
    const confirm = vi.spyOn(window, "confirm");
    const state = fakeAttention([confirmRow()]);
    renderApp();

    await userEvent.click(
      await screen.findByRole("button", { name: "Dismiss" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Hide this warning?");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(state.calls).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("runs the action once the dialog is confirmed", async () => {
    const state = fakeAttention([confirmRow()]);
    renderApp();

    await userEvent.click(
      await screen.findByRole("button", { name: "Dismiss" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Dismiss" }),
    );

    await vi.waitFor(() =>
      expect(state.calls).toEqual(["POST dismiss health-2"]),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("region", { name: /needs attention/i }),
      ).not.toBeInTheDocument(),
    );
  });

  it("counts the rows on the rail, red while any is Blocking", async () => {
    fakeAttention([sabRow(), exdevRow()]);
    renderApp();

    const button = await screen.findByRole("button", {
      name: /overview.*2 need attention, 1 blocking/i,
    });

    expect(within(button).getByText("2")).toBeInTheDocument();
  });

  it("shows an amber badge when only Warnings are left, and none when there is nothing", async () => {
    const state = fakeAttention([exdevRow()]);
    renderApp();

    const button = await screen.findByRole("button", {
      name: /overview.*1 needs? attention/i,
    });
    expect(button).not.toHaveAccessibleName(/blocking/);
    expect(within(button).getByText("1")).toBeInTheDocument();

    await userEvent.click(
      await screen.findByRole("button", { name: "Dismiss" }),
    );
    expect(
      await screen.findByRole("button", { name: "Overview" }),
    ).toBeInTheDocument();
    expect(state.rows).toHaveLength(0);
  });
});

describe("Needs attention lines", () => {
  const stalledRow = (over: Partial<Row> = {}): Row =>
    sabRow({
      id: "stalled-1",
      kind: "stalled_imports",
      severity: "warning",
      message: "Import of Paddington.2014-GRP stalled",
      subject: { ...subject, title_id: 5, grab_id: 9 },
      actions: [],
      ...over,
    });

  it("leads every row with its severity icon, a row about a Title too, and no poster", async () => {
    fakeAttention([sabRow(), stalledRow(), exdevRow()]);
    renderApp();

    const rows = await within(
      await sectionOf(/needs attention/i),
    ).findAllByRole("listitem");

    expect(
      rows.map((r) => within(r).getByRole("img").getAttribute("aria-label")),
    ).toEqual(["Blocking", "Warning", "Warning"]);
    for (const r of rows)
      expect(r.querySelector("[data-poster]")).not.toBeInTheDocument();
  });

  it("reserves a poster box in each loading row", async () => {
    server.use(on(getAttention, () => new Promise(() => {})));
    renderApp();

    const section = await sectionOf(/downloading/i);
    expect(
      section.querySelectorAll('[style*="width: 28px"][style*="height: 40px"]'),
    ).toHaveLength(3);
  });
});
