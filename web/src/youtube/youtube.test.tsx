import {
  getYoutubeChannel,
  listYoutubeChannels,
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
import { youtubeChannel } from "../test/youtube";

const channel = youtubeChannel();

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
              playlist_id: "",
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
