import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { TrashForm } from "./Trash";
import { server } from "../test/server";
import { updateTrash } from "@contract/trash.ts";
import {
  settingsDefaults,
  settingsHandlers,
  type Patched,
} from "../test/settings";
import { on } from "../test/v2";
import { listJobs } from "@contract/system.ts";
import type { Job } from "../api/jobs";
import { listEvents } from "@contract/events.ts";

async function openSettings() {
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
  await userEvent.click(await screen.findByRole("link", { name: "Profiles" }));
}
const renderForm = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TrashForm />
    </QueryClientProvider>,
  );

const trashJob = (over: Partial<Job> = {}): Job => ({
  name: "trash",
  status: "idle",
  disabled_by: null,
  runnable: false,
  last_run: null,
  recent_runs: [],
  next_at: null,
  schedule: {
    every_ms: 3_600_000,
    busy_every_ms: null,
    runs_every_ms: 86_400_000,
  },
  progress: null,
  outcome: null,
  ...over,
});

describe("Update from TRaSH", () => {
  it("says in a Toast that it runs in the background, with a link to Activity, and keeps no line under the button", async () => {
    server.use(on(updateTrash, ({ response }) => response(204).empty()));
    await openSettings();

    await userEvent.click(
      await screen.findByRole("button", { name: "Update from TRaSH" }),
    );

    const toasts = await screen.findByRole("region", { name: "Notifications" });
    expect(
      await within(toasts).findByText("Updating from TRaSH in the background"),
    ).toBeInTheDocument();
    expect(
      within(toasts).getByRole("button", { name: "Watch in Health" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/already up to date|^Updated\.$/i),
    ).not.toBeInTheDocument();
  });

  it("says in a Toast when the request itself failed", async () => {
    server.use(
      on(updateTrash, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "broken",
          },
          { status: 500 },
        ),
      ),
    );
    await openSettings();

    await userEvent.click(
      await screen.findByRole("button", { name: "Update from TRaSH" }),
    );

    const toasts = await screen.findByRole("region", { name: "Notifications" });
    expect(
      await within(toasts).findByText(/update from trash failed/i),
    ).toBeInTheDocument();
  });

  it.each([
    ["updated", "Updated to TRaSH commit abc1234"],
    ["up_to_date", "Already up to date with TRaSH"],
    [
      "rejected",
      "TRaSH’s newest set was rejected. The previous one stays in use.",
    ],
    ["unreachable", "Could not reach TRaSH. Try Again later."],
  ] as const)(
    "reports a pass that ends %s in a Toast on whatever screen the user is on, not the outcome from before",
    async (kind, text) => {
      const state: { job: Job } = {
        job: trashJob({
          outcome: {
            kind: "up_to_date",
            text: "old news",
            at: "2026-10-18T09:00:00Z",
          },
        }),
      };
      server.use(
        on(listJobs, ({ response }) =>
          response(200).json({ items: [state.job] }),
        ),
      );
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      render(<App client={client} />);
      await userEvent.click(
        await screen.findByRole("button", { name: /^Health/ }),
      );
      const jobs = await screen.findByRole("region", {
        name: /^Background jobs/,
      });
      await userEvent.click(
        await within(jobs).findByRole("button", { name: "Show" }),
      );
      const toasts = await screen.findByRole("region", {
        name: "Notifications",
      });
      expect(within(toasts).queryByText("old news")).not.toBeInTheDocument();

      state.job = trashJob({
        outcome: { kind, text, at: "2026-10-18T10:00:00Z" },
      });
      await client.invalidateQueries({ queryKey: ["jobs"] });

      expect(await within(toasts).findByText(text)).toBeInTheDocument();
    },
  );

  it("shows how far a running Metadata refresh is", async () => {
    server.use(
      on(listJobs, ({ response }) =>
        response(200).json({
          items: [
            trashJob({
              name: "refresh",
              status: "running",
              progress: { done: 12, total: 40 },
            }),
          ],
        }),
      ),
    );
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /^Health/ }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Show" }));

    expect(
      await screen.findByText("Refreshing: 12 of 40 Titles"),
    ).toBeInTheDocument();
  });

  it("switches the daily check", async () => {
    const patched: Patched = [];
    server.use(
      ...settingsHandlers(settingsDefaults(), (...sent) => patched.push(sent)),
    );
    renderForm();

    await userEvent.click(
      await screen.findByRole("checkbox", { name: /check trash daily/i }),
    );

    expect(patched).toEqual([["trash", { auto_update: false }]]);
  });
});

describe("What changed", () => {
  it("opens the latest TRaSH update in the Log", async () => {
    const entry = {
      id: 42,
      at: "2026-11-01T09:00:00Z",
      kind: "trash_updated",
      routine: false,
      title_id: null,
      version_id: null,
      episode_id: null,
      grab_id: null,
      request_id: null,
      message: "TRaSH update 1a2b3c4 → 5d6e7f8: 1 changed",
      trigger: { kind: "job", actor: null, via: "trash" },
      reason: "the daily TRaSH check found a newer set",
      data: {
        from: "1a2b3c4",
        to: "5d6e7f8",
        compare_url:
          "https://github.com/TRaSH-Guides/Guides/compare/1a2b3c4...5d6e7f8",
        changes: [],
        unused: 0,
      },
    };
    server.use(
      on(listEvents, ({ response }) => response(200).json({ items: [entry] })),
    );
    await openSettings();

    await userEvent.click(
      await screen.findByRole("button", { name: "What changed" }),
    );

    expect(
      await screen.findByRole("link", { name: "See the changes on GitHub" }),
    ).toHaveAttribute("href", entry.data.compare_url);
  });
});
