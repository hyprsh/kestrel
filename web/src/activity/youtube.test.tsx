import {
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeDownloads,
  removeYoutubeDownload,
} from "@contract/youtube.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import type { Download } from "../api/youtube";
import { App } from "../App";
import { fakeGrabs, grabEntry } from "../test/grabs";
import { fakeQueue, queueItem } from "../test/queue";
import { server } from "../test/server";
import { findToast } from "../test/toasts";
import { on } from "../test/v2";
import { youtubeChannel, youtubeDownload } from "../test/youtube";
import { sinceOf } from "../health/tiles";
import { clockTime } from "../time";
import { downloadState } from "../youtube/downloads";

const NOW = new Date(2026, 9, 22, 12, 0, 0);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const ago = (min: number) =>
  new Date(NOW.getTime() - min * 60_000).toISOString();

const nextTry = ago(-5);
/** Newest first, as the server lists them. */
const everyState = [
  youtubeDownload({ id: 5, url: "https://youtu.be/waiting0001" }),
  youtubeDownload({
    id: 4,
    title: "Songs",
    total: 4,
    done: 1,
    next_try_at: nextTry,
  }),
  youtubeDownload({
    id: 3,
    title: "Stories",
    status: "running",
    total: 13,
    done: 4,
    channel_id: 1,
  }),
  youtubeDownload({
    id: 2,
    title: "Trips",
    status: "failed",
    total: 2,
    done: 1,
    error: "1 of 2 videos failed. One: gone",
    created_at: ago(600),
    finished_at: ago(30),
    channel_id: 1,
  }),
  youtubeDownload({
    id: 1,
    title: "Crafts",
    status: "done",
    total: 13,
    done: 13,
    // Asked for the day before it ended.
    created_at: ago(1500),
    finished_at: ago(50),
    channel_id: 1,
  }),
];

/** The YouTube downloads beside a Grab that runs and two that ended. Returns the ids taken off the list. */
function fakeYouTube(downloads: Download[] = everyState) {
  let left = downloads;
  const removed: number[] = [];
  fakeQueue([queueItem({ grab_id: 1, phase: "downloading" })]);
  fakeGrabs([
    grabEntry({ grab_id: 7, state: "imported", updated_at: ago(40) }),
    grabEntry({
      grab_id: 8,
      state: "failed",
      failure: "lost",
      updated_at: ago(60),
    }),
  ]);
  server.use(
    on(listYoutubeDownloads, ({ response }) =>
      response(200).json({ downloads: left }),
    ),
    on(listYoutubeChannels, ({ response }) =>
      response(200).json({ channels: [youtubeChannel()] }),
    ),
    on(getYoutubeChannel, ({ response }) =>
      response(200).json({ channel: youtubeChannel(), seasons: [] }),
    ),
    on(removeYoutubeDownload, ({ params, response }) => {
      removed.push(Number(params.id));
      left = left.filter((d) => d.id !== Number(params.id));
      return response(204).empty();
    }),
  );
  return removed;
}

async function openActivity() {
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await userEvent.click(
    await screen.findByRole("button", { name: "Activity" }),
  );
}

const section = (name: string) => screen.findByRole("region", { name });
const view = (name: RegExp) =>
  within(screen.getByRole("navigation", { name: "Views" })).getByRole(
    "button",
    { name },
  );
const filter = async (text: string) => {
  const field = screen.getByRole("combobox", { name: "Filter Activity" });
  await userEvent.clear(field);
  await userEvent.type(field, text);
};

describe("YouTube downloads in Activity", () => {
  it("stand beside the Grabs, with how they go and when YouTube is asked again", async () => {
    fakeYouTube();
    await openActivity();
    const live = await section("In progress");
    expect(
      await within(live).findByText("Downloading · 4 of 13 videos"),
    ).toBeInTheDocument();
    expect(
      within(live).getByText(
        `YouTube refuses · next try at ${sinceOf(nextTry)} · 1 of 4 videos`,
      ),
    ).toBeInTheDocument();
    expect(within(live).getByText("Queued")).toBeInTheDocument();
    expect(
      within(live).getByRole("heading", { name: "In progress 4" }),
    ).toBeInTheDocument();
  });

  it("name the day of a try that is not today", () => {
    const day = new Date();
    day.setDate(day.getDate() + 2);
    day.setHours(8, 0);
    const next = day.toISOString();
    const text = downloadState(
      youtubeDownload({ status: "queued", total: 1, next_try_at: next }),
    );
    expect(text).toContain(`next try at ${sinceOf(next)} · 0 of 1 video`);
    expect(sinceOf(next)).not.toBe(clockTime(next));
  });

  it("are in History where they ended, among the Grabs, and in the counts", async () => {
    fakeYouTube();
    await openActivity();
    const history = await section("History");
    const rows = () =>
      within(history)
        .getAllByText(/^(Imported|Failed · .*)$/)
        .map((e) => e.textContent);
    await waitFor(() =>
      expect(rows()).toEqual([
        "Failed · 1 of 2 videos failed. One: gone",
        "Imported",
        "Imported",
        "Failed · the download client lost the job",
      ]),
    );
    expect(within(history).getAllByRole("heading", { level: 3 })).toHaveLength(
      1,
    ); // All of them ended today
    expect(view(/^Everything/)).toHaveTextContent("8");
    expect(view(/^In progress/)).toHaveTextContent("4");
    expect(view(/^Imported/)).toHaveTextContent("2");
    expect(view(/^Failed/)).toHaveTextContent("2");
    expect(screen.getByText(/^8 downloads · since /)).toBeInTheDocument();
  });

  it("are all that kind:youtube leaves, and no other kind leaves them", async () => {
    fakeYouTube();
    await openActivity();
    await screen.findByText("Stories");
    await filter("kind:youtube");
    await waitFor(() => expect(view(/^Everything/)).toHaveTextContent("5"));
    expect(screen.getByText("Crafts")).toBeInTheDocument();
    expect(view(/^Imported/)).toHaveTextContent("1");
    await filter("kind:movie,series");
    await waitFor(() => expect(screen.queryByText("Crafts")).toBeNull());
    expect(screen.queryByText("Stories")).toBeNull();
    await filter("stories");
    expect(await screen.findByText("Stories")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Songs")).toBeNull());
  });

  it("are stopped, and open their channel, from their row", async () => {
    const removed = fakeYouTube();
    await openActivity();
    await userEvent.click(
      await screen.findByRole("button", { name: "Stop Songs" }),
    );
    await findToast("YouTube download stopped");
    expect(removed).toEqual([4]);
    await waitFor(() => expect(screen.queryByText("Songs")).toBeNull());
    await userEvent.click(
      screen.getByRole("button", { name: "Open Test Kids" }),
    );
    const page = await screen.findByRole("region", { name: "Test Kids" });
    // What is on its way there, and only that.
    const mine = within(
      await within(page).findByRole("list", { name: "Downloads" }),
    );
    expect(mine.getAllByRole("listitem")).toHaveLength(1);
    expect(mine.getByText("Downloading · 4 of 13 videos")).toBeInTheDocument();
    await userEvent.click(mine.getByRole("button", { name: "Stop Stories" }));
    await waitFor(() => expect(removed).toEqual([4, 3]));
  });

  it("open in place once ended: why one failed, its channel, and Clear", async () => {
    const removed = fakeYouTube();
    await openActivity();
    await userEvent.click(
      await screen.findByRole("button", { name: /Crafts/ }),
    );
    expect(screen.getByText("13 of 13 videos done.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Trips/ }));
    expect(
      screen.getByText("1 of 2 videos failed. One: gone", { exact: true }),
    ).toBeInTheDocument();
    expect(
      within(await section("History")).getByRole("button", {
        name: "Open Test Kids",
      }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await findToast("YouTube download cleared");
    expect(removed).toEqual([2]);
    await waitFor(() => expect(screen.queryByText("Trips")).toBeNull());
  });

  it("from before their show and end were kept stand at the time they were asked for, with no Open", async () => {
    fakeYouTube([
      youtubeDownload({
        title: "Old",
        status: "done",
        total: 1,
        done: 1,
        created_at: ago(50),
      }),
    ]);
    await openActivity();
    await userEvent.click(await screen.findByRole("button", { name: /Old/ }));
    expect(screen.getByText("11:10")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Open / }),
    ).not.toBeInTheDocument();
  });

  it("are stopped on a phone after a tap on the row", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const removed = fakeYouTube();
    await openActivity();
    await userEvent.click(
      await screen.findByRole("button", { name: /Stories/ }),
    );
    expect(
      screen.getByRole("button", { name: "Open Test Kids" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(removed).toEqual([3]));
  });
});
