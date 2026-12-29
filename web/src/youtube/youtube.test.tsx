import {
  addYoutubeDownload,
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeDownloads,
  removeYoutubeVideo,
} from "@contract/youtube.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { on } from "../test/v2";

const channel = {
  id: 1,
  youtube_id: "UCx",
  title: "Test Kids",
  root_folder: "/data/tv",
  folder: "Test Kids",
  description: "Songs and stories",
  has_poster: true,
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
  it("queues a pasted link and shows how the download goes", async () => {
    let sent: unknown;
    server.use(
      on(addYoutubeDownload, async ({ request, response }) => {
        sent = await request.json();
        return response(201).json({
          id: 1,
          url: "https://youtu.be/aaaaaaaaaa1",
          root_folder: "/data/tv",
          status: "queued",
          title: "",
          total: 0,
          done: 0,
          error: "",
          created_at: "2026-03-04T00:00:00Z",
        });
      }),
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
            },
          ],
        }),
      ),
    );
    await openYouTube();
    expect(
      await screen.findByText("Downloading, 1 of 4 done"),
    ).toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: "YouTube link" }),
      "https://youtu.be/aaaaaaaaaa1",
    );
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(sent).toEqual({ url: "https://youtu.be/aaaaaaaaaa1" });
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
      await screen.findByRole("textbox", { name: "YouTube link" }),
    ).toBeInTheDocument();
  });
});
