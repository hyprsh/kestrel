import { on } from "../test/v2";
import { cancelGrab } from "@contract/acquire.ts";
import {
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeDownloads,
  removeYoutubeDownload,
} from "@contract/youtube.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row } from "../test/library";
import { fakeQueue, queueItem as item } from "../test/queue";
import { server } from "../test/server";
import { findToast } from "../test/toasts";
import { youtubeChannel, youtubeDownload } from "../test/youtube";
import { sinceOf } from "../health/tiles";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

/** Cancel is in the row's menu. */
async function cancel(label: string) {
  await userEvent.click(
    await screen.findByRole("button", { name: /^Actions for / }),
  );
  await userEvent.click(await screen.findByRole("menuitem", { name: label }));
}

describe("Overview", () => {
  it('is the home screen and shows a "Downloading" card with a download as one line per Grab: the Title, a progress bar, the percentage and the time left', async () => {
    fakeQueue([item()]);
    renderApp();

    const section = await screen.findByRole("region", { name: /downloading/i });
    const row = await within(section).findByRole("listitem");
    expect(row).toHaveTextContent("Paddington");
    expect(within(row).getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "75",
    );
    expect(row).toHaveTextContent("75% · 2 min");
    // The release name, byte counts and Slot are on Activity.
    expect(row).not.toHaveTextContent("Paddington.2014.1080p.BluRay.x264-GRP");
    expect(
      within(row).getByRole("img", { name: "HD: Downloading 75%" }),
    ).toBeInTheDocument(); // the Slot's chip, for a Movie
    expect(within(row).queryByText("Upgrade")).not.toBeInTheDocument();
  });

  it("lists the YouTube downloads that wait or run after the Grabs, opens their channel and stops them", async () => {
    fakeQueue([item()]);
    const removed: number[] = [];
    const nextTry = "2026-03-04T12:00:00Z";
    let list = [
      youtubeDownload({
        id: 3,
        title: "Songs",
        total: 4,
        done: 1,
        next_try_at: nextTry,
      }),
      youtubeDownload({
        id: 2,
        title: "Stories",
        status: "running",
        total: 13,
        done: 4,
        channel_id: 1,
      }),
      youtubeDownload({ id: 1, title: "Crafts", status: "done" }),
    ];
    server.use(
      on(listYoutubeDownloads, ({ response }) =>
        response(200).json({ downloads: list }),
      ),
      on(listYoutubeChannels, ({ response }) =>
        response(200).json({ channels: [youtubeChannel()] }),
      ),
      on(getYoutubeChannel, ({ response }) =>
        response(200).json({ channel: youtubeChannel(), seasons: [] }),
      ),
      on(removeYoutubeDownload, ({ params, response }) => {
        removed.push(Number(params.id));
        list = list.filter((d) => d.id !== Number(params.id));
        return response(204).empty();
      }),
    );
    renderApp();

    const card = within(
      await screen.findByRole("region", { name: "Downloading" }),
    );
    await card.findByText("Downloading · 4 of 13 videos");
    const rows = card.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Paddington");
    expect(rows[1]).toHaveTextContent("Stories");
    expect(rows[2]).toHaveTextContent(
      `SongsYouTube refuses · next try at ${sinceOf(nextTry)} · 1 of 4 videos`,
    );

    await userEvent.click(
      card.getByRole("button", { name: "Actions for Songs" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Stop" }),
    );
    await findToast("YouTube download stopped");
    expect(removed).toEqual([3]);

    await userEvent.click(card.getByRole("button", { name: /^Stories/ }));
    expect(
      await screen.findByRole("region", { name: "Test Kids" }),
    ).toBeInTheDocument();
  });

  it("names the episodes of a Series Grab after the Title", async () => {
    fakeQueue([
      item({ title: "Severance", kind: "series", episodes: ["S02E04"] }),
    ]);
    renderApp();

    const row = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findByRole("listitem");
    expect(row).toHaveTextContent("Severance S02E04");
  });

  it("lets a long Title name truncate and keeps the episode range of a Grab whole", async () => {
    fakeQueue([
      item({
        title: "Breaking Bad and the Long Road Home",
        kind: "series",
        episodes: ["S05E09-E10"],
      }),
    ]);
    renderApp();

    const row = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findByRole("listitem");
    const range = within(row).getByText("S05E09-E10");
    const name = within(row).getByText("Breaking Bad and the Long Road Home");
    expect(name).not.toContainElement(range);
    expect(range.parentElement).toBe(name.parentElement);
  });

  it("links its header to Activity", async () => {
    fakeQueue([item()]);
    renderApp();

    const section = await screen.findByRole("region", { name: /downloading/i });
    await userEvent.click(
      await within(section).findByRole("button", { name: "Open Activity" }),
    );

    expect(location.pathname).toBe("/activity");
  });

  it("shows the Title's poster as a small lazy thumbnail", async () => {
    fakeQueue([item({ has_poster: true })]);
    renderApp();

    const row = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findByRole("listitem");
    const poster = row.querySelector("img");
    expect(poster).toHaveAttribute(
      "src",
      expect.stringContaining("/titles/5/poster"),
    );
    expect(poster).toHaveAttribute("loading", "lazy");
  });

  it("shows the placeholder for a Title without a poster, and no poster for a deleted Title", async () => {
    fakeQueue([
      item({ grab_id: 1 }),
      item({
        grab_id: 2,
        title_id: null,
        title: "",
        year: null,
        release_name: "Gone.2001-GRP",
      }),
    ]);
    renderApp();

    const [plain, deleted] = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findAllByRole("listitem");
    expect(plain.querySelector("[data-poster]")).toBeInTheDocument();
    expect(plain.querySelector("img")).not.toBeInTheDocument();
    expect(deleted).toHaveTextContent("Deleted Title");
    expect(deleted.querySelector("[data-poster]")).not.toBeInTheDocument();
  });

  it("opens the Title from its row", async () => {
    fakeQueue([item({ title_id: 1 })]);
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    renderApp();

    const section = await screen.findByRole("region", { name: /downloading/i });
    const [listItem] = await within(section).findAllByRole("listitem");
    await userEvent.click(
      within(listItem).getAllByRole("button", { hidden: true })[0],
    ); // the row's whole-row button

    expect(
      await screen.findByRole("region", { name: /paddington/i }),
    ).toBeInTheDocument();
  });

  it("does not open a deleted Title", async () => {
    fakeQueue([item({ title_id: null, title: "" })]);
    renderApp();

    const listItem = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findByRole("listitem");
    await userEvent.click(
      within(listItem).getAllByRole("button", { hidden: true })[0],
    );
    expect(
      screen.queryByRole("region", { name: /deleted title/i }),
    ).not.toBeInTheDocument();
  });

  it("shows a download that finished as importing, and a paused, queued or post-processing one as such, without a bar when the size is unknown", async () => {
    fakeQueue([
      item({ grab_id: 1, phase: "importing", bytes_left: 0, eta: null }),
      item({ grab_id: 2, phase: "paused", release_name: "B", eta: null }),
      item({
        grab_id: 3,
        phase: "queued",
        release_name: "C",
        bytes_total: 0,
        bytes_left: 0,
        eta: null,
      }),
      item({
        grab_id: 4,
        phase: "post_processing",
        release_name: "D",
        bytes_left: 0,
        eta: null,
      }),
    ]);
    renderApp();

    const rows = await within(
      await screen.findByRole("region", { name: /downloading/i }),
    ).findAllByRole("listitem");

    expect(rows[0]).toHaveTextContent("Importing");
    expect(rows[1]).toHaveTextContent("Paused");
    expect(rows[2]).toHaveTextContent("Queued");
    expect(within(rows[2]).queryByRole("progressbar")).not.toBeInTheDocument();
    expect(rows[3]).toHaveTextContent("Post-processing");
  });

  it("says so when nothing is downloading", async () => {
    fakeQueue([]);
    renderApp();

    expect(
      await screen.findByText(/^nothing downloading$/i),
    ).toBeInTheDocument();
  });

  it("cancels a Grab without blocklisting and the row goes away", async () => {
    const state = fakeQueue([item()]);
    renderApp();

    await cancel("Cancel");

    expect(
      await screen.findByText(/^nothing downloading$/i),
    ).toBeInTheDocument();
    expect(state.cancels).toEqual([{ id: "1", body: { blocklist: false } }]);
    expect(await findToast("Grab cancelled")).toBeInTheDocument();
  });

  it("cancels and blocklists in one step", async () => {
    const state = fakeQueue([item()]);
    renderApp();

    await cancel("Cancel and Blocklist");

    expect(
      await screen.findByText(/^nothing downloading$/i),
    ).toBeInTheDocument();
    expect(state.cancels).toEqual([{ id: "1", body: { blocklist: true } }]);
    expect(
      await findToast("Grab cancelled and its Release blocklisted"),
    ).toBeInTheDocument();
  });

  it("says in a Toast when a Grab could not be cancelled, and keeps the row", async () => {
    fakeQueue([item()]);
    server.use(
      on(cancelGrab, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "client offline",
          },
          { status: 500 },
        ),
      ),
    );
    renderApp();

    await cancel("Cancel");

    expect(
      await findToast("Could not cancel the Grab: client offline"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Actions for Paddington/ }),
    ).toBeInTheDocument();
  });
});
