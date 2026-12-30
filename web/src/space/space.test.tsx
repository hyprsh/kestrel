import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import { freeSpace, getSpace } from "@contract/space.ts";
import { App } from "../App";
import type { Space } from "../api/space";
import { server } from "../test/server";
import { on } from "../test/v2";

const overview: Space = {
  state: "ready",
  history_since: "2025-01-01T00:00:00Z",
  unread_servers: [],
  unidentified_plays: 0,
  proposals: [
    {
      title_id: 1,
      season: null,
      title: "Paddington",
      year: 2014,
      watched: "never",
      size: 2048,
      files: 1,
      last_played_at: null,
      arrived_at: "2025-02-01T00:00:00Z",
    },
    {
      title_id: 2,
      season: 1,
      title: "Dark",
      year: 2017,
      watched: "all",
      size: 1024,
      files: 10,
      last_played_at: "2025-03-01T00:00:00Z",
      arrived_at: "2025-02-01T00:00:00Z",
    },
  ],
  kept: [],
};

afterEach(() => history.replaceState(null, "", "/"));

describe("Free up space", () => {
  it("ticks nothing by itself, and deletes only the ticked after a confirm", async () => {
    const sent: unknown[] = [];
    server.use(
      on(getSpace, ({ response }) => response(200).json(overview)),
      on(freeSpace, async ({ request, response }) => {
        sent.push(await request.clone().json());
        return response(200).json({ deleted: 1, bytes: 1024, failed: [] });
      }),
    );
    const user = userEvent.setup();
    history.replaceState(null, "", "/space");
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );

    expect(
      await screen.findByRole("button", { name: /^Delete 0 items/ }),
    ).toBeDisabled();
    // What a filter hides is not deleted, ticked or not.
    await user.click(
      screen.getByRole("checkbox", { name: "Delete Paddington (2014)" }),
    );
    await user.click(screen.getByRole("tab", { name: "Series" }));
    await user.click(
      screen.getByRole("checkbox", { name: "Delete Dark (2017), season 1" }),
    );
    await user.click(screen.getByRole("button", { name: /^Delete 1 item/ }));
    expect(sent).toEqual([]);
    await user.click(
      await screen.findByRole("button", { name: "Delete Files" }),
    );
    expect(await screen.findByText(/Deleted 1 item/)).toBeInTheDocument();
    expect(sent).toEqual([{ items: [{ title_id: 2, season: 1 }] }]);
  });
});
