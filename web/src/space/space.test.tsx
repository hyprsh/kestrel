import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import {
  deleteTrash,
  freeSpace,
  getSpace,
  undoTrash,
} from "@contract/space.ts";
import { App } from "../App";
import type { Proposal, Space } from "../api/space";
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
      copy: null,
      title: "Paddington",
      year: 2014,
      watched: "never",
      size: 2048,
      files: 1,
      last_played_at: null,
      arrived_at: "2025-02-01T00:00:00Z",
      released_on: "2014-11-28",
    },
    {
      title_id: 2,
      season: 1,
      copy: null,
      title: "Dark",
      year: 2017,
      watched: "all",
      size: 1024,
      files: 10,
      last_played_at: "2025-03-01T00:00:00Z",
      arrived_at: "2025-02-01T00:00:00Z",
      released_on: "2017-12-01",
    },
  ],
  trash: [],
  trash_size: 0,
  kept: [],
};

const trashed = (id: string, title: string, size: number) => ({
  id,
  title,
  year: 2014,
  season: null,
  copy: null,
  size,
  files: 1,
  reachable: true,
  expires_at: "2030-01-08T12:00:00Z",
});

function open(
  address = "/space",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  history.replaceState(null, "", address);
  render(<App client={client} />);
  return userEvent.setup();
}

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
    const user = open();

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
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("wait 7 days in the trash");
    expect(dialog).not.toHaveTextContent(/permanent|cannot/);
    await user.click(
      await screen.findByRole("button", { name: "Delete Files" }),
    );
    const done = await screen.findByText(/Moved 1 item to the trash/);
    expect(done).toHaveTextContent("will be free once deleted for good");
    expect(sent).toEqual([{ items: [{ title_id: 2, season: 1, copy: null }] }]);
  });

  it("filters and sorts by the address, counts what is left and deletes only that", async () => {
    const sent: unknown[] = [];
    const gb = 1024 ** 3;
    const [movie, season] = overview.proposals as [Proposal, Proposal];
    server.use(
      on(getSpace, ({ response }) =>
        response(200).json({
          ...overview,
          proposals: [
            { ...movie, size: 60 * gb },
            { ...season, size: 30 * gb },
            { ...season, season: 2, size: 5 * gb },
          ],
        }),
      ),
      on(freeSpace, async ({ request, response }) => {
        sent.push(await request.clone().json());
        return response(200).json({ deleted: 1, bytes: 1024, failed: [] });
      }),
    );
    const user = open("/space?q=sort:size-asc");
    const names = () =>
      within(screen.getByRole("list", { name: "Suggested to delete" }))
        .getAllByRole("checkbox")
        .map((box) => box.getAttribute("aria-label"));
    await screen.findByText("3 listed, 95 GB");
    expect(names()).toEqual([
      "Delete Dark (2017), season 2",
      "Delete Dark (2017), season 1",
      "Delete Paddington (2014)",
    ]);
    await user.click(screen.getByRole("checkbox", { name: "Tick all shown" }));
    expect(
      screen.getByRole("button", { name: "Delete 3 items (95 GB)" }),
    ).toBeEnabled();

    // One step of a scale takes the place of the other.
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(
      await screen.findByRole("menuitemcheckbox", { name: "At least 50 GB" }),
    );
    await user.click(
      screen.getByRole("menuitemcheckbox", { name: "At least 25 GB" }),
    );
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("tab", { name: "Series" }));
    await screen.findByText("1 listed, 30 GB");
    expect(new URLSearchParams(location.search).get("q")).toBe(
      "sort:size-asc size:25gb kind:series",
    );
    await user.click(
      screen.getByRole("button", { name: "Delete 1 item (30 GB)" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Delete Files" }),
    );
    await screen.findByText(/Moved 1 item to the trash/);
    expect(sent).toEqual([{ items: [{ title_id: 2, season: 1, copy: null }] }]);

    await user.type(
      screen.getByRole("combobox", { name: "Filter the suggestions" }),
      " nothing",
    );
    await screen.findByText("Nothing matches the filter.");
    expect(
      screen.getByRole("checkbox", { name: "Tick all shown" }),
    ).toBeDisabled();
  });

  it("adds nothing to a deletion while its question is open", async () => {
    const sent: unknown[] = [];
    const movie = overview.proposals[0]!;
    // 51 rows, of which the last is not shown.
    let proposals = Array.from({ length: 51 }, (_, i) => ({
      ...movie,
      title_id: i + 1,
      title: `Movie ${i + 1}`,
      size: 100 - i,
    }));
    server.use(
      on(getSpace, ({ response }) =>
        response(200).json({ ...overview, proposals }),
      ),
      on(freeSpace, async ({ request, response }) => {
        sent.push(await request.clone().json());
        return response(200).json({ deleted: 1, bytes: 1024, failed: [] });
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const user = open("/space?q=sort:size-asc", client);
    await user.click(
      await screen.findByRole("checkbox", { name: "Delete Movie 51 (2014)" }),
    );
    await user.click(
      screen.getByRole("checkbox", { name: "Delete Movie 2 (2014)" }),
    );
    await user.click(screen.getByRole("button", { name: /^Sort/ }));
    await user.click(
      await screen.findByRole("menuitemradio", { name: "Largest" }),
    );
    await user.click(
      await screen.findByRole("button", { name: /^Delete 1 item/ }),
    );
    await screen.findByRole("alertdialog");
    // Movie 1 drops out, which moves the ticked Movie 51 into view.
    proposals = proposals.slice(1);
    await client.invalidateQueries({ queryKey: ["space"] });
    await screen.findByLabelText("Delete Movie 51 (2014)");
    await user.click(screen.getByRole("button", { name: "Delete Files" }));
    await screen.findByText(/Moved 1 item to the trash/);
    expect(sent).toEqual([
      { items: [{ title_id: 2, season: null, copy: null }] },
    ]);
  });

  it("says which Version goes and which stays, and sends that one only", async () => {
    const sent: unknown[] = [];
    const dark = overview.proposals[1]!;
    server.use(
      on(getSpace, ({ response }) =>
        response(200).json({
          ...overview,
          proposals: [
            { ...dark, copy: "uhd", watched: "never", last_played_at: null },
            { ...dark, season: 2, copy: "hd", watched: "partly" },
          ],
          trash: [{ ...trashed("a", "Up", 1024), copy: "uhd" }],
          trash_size: 1024,
        }),
      ),
      on(freeSpace, async ({ request, response }) => {
        sent.push(await request.clone().json());
        return response(200).json({ deleted: 1, bytes: 1024, failed: [] });
      }),
    );
    const user = open();
    const list = await screen.findByRole("list", {
      name: "Suggested to delete",
    });
    expect(list).toHaveTextContent(
      "4K goes, HD staysno play found, since Feb 2025",
    );
    expect(list).toHaveTextContent("HD goes, 4K stayslast played Mar 1, 2025");
    expect(
      screen.getByRole("button", {
        name: "Undo deleting Up (2014), 4K Version",
      }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("checkbox", {
        name: "Delete Dark (2017), season 1, 4K Version",
      }),
    );
    await user.click(screen.getByRole("button", { name: /^Delete 1 item/ }));
    await user.click(
      await screen.findByRole("button", { name: "Delete Files" }),
    );
    await screen.findByText(/Moved 1 item to the trash/);
    expect(sent).toEqual([
      { items: [{ title_id: 2, season: 1, copy: "uhd" }] },
    ]);
  });

  it("lists the trash, puts back on Undo and says why it could not", async () => {
    let trash = [trashed("a", "Paddington", 2048), trashed("b", "Up", 1024)];
    server.use(
      on(getSpace, ({ response }) =>
        response(200).json({ ...overview, trash, trash_size: 3072 }),
      ),
      on(undoTrash, ({ params, response }) => {
        if (params.id === "b")
          return response("default").json(
            {
              type: "about:blank",
              title: "conflict",
              status: 409,
              code: "cannot_undo",
              detail: "Another file is at /media/up.mkv now",
            },
            { status: 409 },
          );
        trash = trash.filter((e) => e.id !== params.id);
        return response(200).json({ missing: [], unlisted: ["e1.mkv"] });
      }),
    );
    const user = open();
    const list = await screen.findByRole("region", { name: "Trash" });
    expect(list).toHaveTextContent(
      "still take up their space. Deleting them for good frees 3 KB",
    );
    expect(list).toHaveTextContent("deleted for good on Jan 8, 2030");
    await user.click(
      screen.getByRole("button", { name: "Undo deleting Up (2014)" }),
    );
    expect(
      await screen.findByText(/Another file is at \/media\/up.mkv now/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Undo deleting Paddington (2014)" }),
    );
    expect(
      await screen.findByText(
        /Paddington \(2014\) is back in the Library\. e1\.mkv: on the disk but not in the Library/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Undo deleting Paddington (2014)" }),
    ).toBeNull();
  });

  it("deletes for good only after a confirm, and only then says space is free", async () => {
    const sent: unknown[] = [];
    let trash = [
      trashed("a", "Paddington", 2048),
      { ...trashed("b", "Up", 1024), reachable: false },
    ];
    server.use(
      on(getSpace, ({ response }) =>
        response(200).json({ ...overview, trash, trash_size: 4096 }),
      ),
      on(deleteTrash, async ({ request, response }) => {
        sent.push(await request.clone().json());
        trash = trash.slice(1);
        return response(200).json({ deleted: 1, bytes: 2048, failed: [] });
      }),
    );
    const user = open();
    await user.click(
      await screen.findByRole("button", { name: "Delete All Now" }),
    );
    expect(sent).toEqual([]);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "cannot be put back",
    );
    // What the server says all of it frees: two entries can hold links to one file.
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/free 4\S* KB/);
    await user.click(screen.getByRole("button", { name: "Delete for Good" }));
    expect(
      await screen.findByText(/Deleted 1 item for good and freed/),
    ).toBeInTheDocument();
    // Not the one whose disk is away.
    expect(sent).toEqual([{ ids: ["a"] }]);
    expect(screen.getByRole("region", { name: "Trash" })).toHaveTextContent(
      "its disk cannot be reached or an Undo was cut short, so it stays",
    );
  });
});
