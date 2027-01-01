import {
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeDownloads,
  removeYoutubeVideo,
  setYoutubeRating,
} from "@contract/youtube.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { on } from "../test/v2";
import { clockTime } from "../time";

const channel = {
  id: 1,
  youtube_id: "UCx",
  title: "Test Kids",
  root_folder: "/data/tv",
  folder: "Test Kids",
  description: "Songs and stories",
  has_poster: true,
  rating: "TV-Y",
  chosen_rating: null,
  rating_by_hand: false,
  videos: 1,
  size: 5_000_000,
  cover_video_id: 3,
  added_at: "2026-03-04T00:00:00Z",
};

async function openYouTube() {
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  await userEvent.click(await screen.findByRole("tab", { name: "YouTube" }));
}

describe("YouTube in the Library", () => {
  it("shows how a download goes", async () => {
    const nextTry = "2026-03-04T14:05:00Z";
    server.use(
      on(listYoutubeDownloads, ({ response }) =>
        response(200).json({
          downloads: [
            {
              id: 2,
              url: "u",
              root_folder: "/data/tv",
              status: "running",
              title: "Stories",
              total: 4,
              done: 1,
              error: "",
              created_at: "2026-03-04T00:00:00Z",
              next_try_at: null,
            },
            {
              id: 3,
              url: "u",
              root_folder: "/data/tv",
              status: "queued",
              title: "Songs",
              total: 4,
              done: 1,
              error: "",
              created_at: "2026-03-04T00:00:00Z",
              next_try_at: nextTry,
            },
          ],
        }),
      ),
    );
    await openYouTube();
    expect(
      await screen.findByText("Downloading, 1 of 4 done"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `YouTube refuses for now, 1 of 4 done. Next try at ${clockTime(nextTry)}`,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop Songs" }),
    ).toBeInTheDocument();
  });

  it("offers the command menu where there is no channel yet", async () => {
    await openYouTube();
    expect(screen.queryByRole("textbox", { name: "YouTube link" })).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: "Add from YouTube" }),
    );
    expect(
      await screen.findByPlaceholderText(/paste a YouTube link/),
    ).toBeInTheDocument();
  });

  it("deletes a video only after a confirmation", async () => {
    const deleted: number[] = [];
    server.use(
      on(listYoutubeChannels, ({ response }) =>
        response(200).json({ channels: [channel] }),
      ),
      on(getYoutubeChannel, ({ response }) =>
        response(200).json({
          channel,
          seasons: [
            {
              number: 1,
              title: "Videos",
              videos: [
                {
                  id: 3,
                  number: 1,
                  title: "A day out",
                  size: 5_000_000,
                  added_at: "2026-03-04T00:00:00Z",
                },
              ],
            },
          ],
        }),
      ),
      on(removeYoutubeVideo, ({ params, response }) => {
        deleted.push(Number(params.id));
        return response(204).empty();
      }),
    );
    await openYouTube();
    await userEvent.click(
      await screen.findByRole("button", { name: /Test Kids/ }),
    );
    // A page of its own with its own address, not a dialog.
    expect(
      await screen.findByRole("heading", { level: 1, name: "Test Kids" }),
    ).toBeInTheDocument();
    expect(location.pathname).toBe("/library/youtube/1");
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete A day out" }),
    );
    expect(deleted).toEqual([]);
    const confirm = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Delete Video" }),
    );
    expect(deleted).toEqual([3]);
    await userEvent.click(
      screen.getByRole("button", { name: "Back to Library" }),
    );
    expect(
      await screen.findByRole("button", { name: /Test Kids/ }),
    ).toBeInTheDocument();
  });

  it("sets a show's age rating on its page", async () => {
    const sent: unknown[] = [];
    server.use(
      on(listYoutubeChannels, ({ response }) =>
        response(200).json({ channels: [channel] }),
      ),
      on(getYoutubeChannel, ({ response }) =>
        response(200).json({ channel, seasons: [] }),
      ),
      on(setYoutubeRating, async ({ request, response }) => {
        sent.push(await request.json());
        return response(200).json(channel);
      }),
    );
    await openYouTube();
    await userEvent.click(
      await screen.findByRole("button", { name: /Test Kids/ }),
    );
    const rating = await screen.findByRole("combobox", { name: "Age rating" });
    expect(rating).toHaveDisplayValue("Automatic (TV-Y)");
    await userEvent.selectOptions(rating, "TV-PG");
    expect(sent).toEqual([{ rating: "TV-PG" }]);
  });
});
