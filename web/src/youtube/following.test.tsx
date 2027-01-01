import {
  followYoutube,
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeFollows,
  unfollowYoutube,
} from "@contract/youtube.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "bun:test";
import type { Channel, Follow } from "../api/youtube";
import { renderApp } from "../command/testkit";
import { sinceOf } from "../health/tiles";
import { server } from "../test/server";
import { on } from "../test/v2";
import { youtubeChannel, youtubeFollow } from "../test/youtube";

const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString();

/** The page of a show with a playlist's season, and what is followed. */
async function openShow({
  channel = youtubeChannel(),
  follows = [],
  empty = false,
  refuse,
  unlisted = false,
}: {
  channel?: Channel;
  follows?: Follow[];
  empty?: boolean;
  refuse?: string;
  /** The list of follows cannot be had. */
  unlisted?: boolean;
} = {}) {
  let list = follows;
  const sent: unknown[] = [];
  server.use(
    on(listYoutubeChannels, ({ response }) =>
      response(200).json({ channels: [channel] }),
    ),
    on(getYoutubeChannel, ({ response }) =>
      response(200).json({
        channel,
        seasons: empty
          ? []
          : [
              {
                number: 2,
                title: "Stories",
                playlist_id: "PLstories",
                videos: [],
              },
            ],
      }),
    ),
    on(listYoutubeFollows, ({ response }) =>
      unlisted
        ? response("default").json(
            {
              type: "about:blank",
              title: "Internal",
              status: 500,
              code: "internal",
              detail: "No list",
            },
            { status: 500 },
          )
        : response(200).json({ follows: list }),
    ),
    on(followYoutube, async ({ request, response }) => {
      const body = (await request.json()) as { url: string };
      sent.push(body);
      if (refuse)
        return response("default").json(
          {
            type: "about:blank",
            title: "youtube",
            status: 502,
            code: "youtube",
            detail: refuse,
          },
          { status: 502 },
        );
      const made = body.url.includes("list=")
        ? youtubeFollow({
            id: 2,
            kind: "playlist",
            youtube_id: "PLstories",
            title: "Stories",
          })
        : youtubeFollow();
      list = [...list, made];
      return response(201).json(made);
    }),
    on(unfollowYoutube, ({ params, response }) => {
      list = list.filter((f) => f.id !== Number(params.id));
      return response(204).empty();
    }),
  );
  history.replaceState(null, "", "/library/youtube/1");
  renderApp();
  await screen.findByRole("heading", { level: 1, name: channel.title });
  return sent;
}

describe("Following on a show's page", () => {
  beforeEach(() => history.replaceState(null, "", "/"));

  it("says how each follow goes", async () => {
    const next = hours(40);
    await openShow({
      follows: [
        youtubeFollow({ checked_at: hours(-3), failed: 1, skipped: 2 }),
        youtubeFollow({
          id: 2,
          kind: "playlist",
          youtube_id: "PLstories",
          title: "Stories",
          checked_at: hours(-20),
          next_check_at: next,
          error: "YouTube refuses this server for now.",
          waiting: 1,
        }),
        youtubeFollow({ id: 3, youtube_id: "UCz", title: "Z", channel_id: 9 }),
      ],
    });
    const [channel, playlist, ...others] = within(
      await screen.findByRole("list", { name: "Following" }),
    ).getAllByRole("listitem");
    expect(others).toEqual([]);
    expect(channel).toHaveTextContent(
      "Test KidsChannel · Checked 3 h ago1 failed · 2 skipped: not made for kids",
    );
    expect(playlist).toHaveTextContent(
      `StoriesPlaylist · Checked 20 h agoYouTube refuses this server for now. Next check at ${sinceOf(next)}.1 new video waiting`,
    );
    // Both are followed, so nothing is offered.
    expect(screen.queryByRole("button", { name: /^Follow/ })).toBeNull();
  });

  it("follows the channel, only for new videos unless told otherwise, and unfollows", async () => {
    const sent = await openShow();
    await userEvent.click(
      await screen.findByRole("button", { name: "Follow Test Kids" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("radio", { name: "Only new videos" }),
    ).toBeChecked();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Follow" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Unfollow Test Kids" }),
    );
    expect(sent).toEqual([
      { url: "https://www.youtube.com/channel/UCx", existing: false },
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("button", { name: "Follow Test Kids" });
  });

  it("follows a season's playlist into this show, with all of it", async () => {
    const sent = await openShow({
      channel: youtubeChannel({ youtube_id: "show:1", title: "Bedtime" }),
    });
    // A show of one's own is no channel to follow.
    expect(screen.queryByRole("region", { name: "Following" })).toBeNull();
    await userEvent.click(
      await screen.findByRole("button", { name: "Follow Stories" }),
    );
    await userEvent.click(
      await screen.findByRole("radio", { name: "Also the whole playlist now" }),
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Follow",
      }),
    );
    await screen.findByRole("button", { name: "Unfollow Stories" });
    expect(sent).toEqual([
      {
        url: "https://www.youtube.com/playlist?list=PLstories",
        existing: true,
        show: "Bedtime",
      },
    ]);
    expect(screen.queryByRole("button", { name: "Follow Stories" })).toBeNull();
  });

  it("says in the dialog why YouTube could not be asked", async () => {
    await openShow({ refuse: "YouTube refuses this server for now." });
    await userEvent.click(
      await screen.findByRole("button", { name: "Follow Test Kids" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Follow" }),
    );
    await within(dialog).findByText("YouTube refuses this server for now.");
  });

  it("has a page for a show without a video, and says that deleting it ends its follows", async () => {
    await openShow({
      channel: youtubeChannel({ videos: 0, size: 0, cover_video_id: null }),
      follows: [youtubeFollow()],
      empty: true,
    });
    await screen.findByText("No video yet. New ones come by themselves.");
    await userEvent.click(
      screen.getByRole("button", { name: "Channel actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete Channel" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toHaveTextContent(
        "Kestrel stops following Test Kids.",
      ),
    );
  });

  it("warns that deleting ends the follows also when they cannot be listed", async () => {
    await openShow({ unlisted: true });
    await userEvent.click(
      screen.getByRole("button", { name: "Channel actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete Channel" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alertdialog")).toHaveTextContent(
        "Kestrel also stops following what brings new videos into it.",
      ),
    );
  });
});
