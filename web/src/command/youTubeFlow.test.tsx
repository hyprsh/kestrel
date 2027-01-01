import {
  addYoutubeDownload,
  followYoutube,
  listYoutubeChannels,
  lookUpYoutubeLink,
} from "@contract/youtube.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "bun:test";
import { server } from "../test/server";
import { settingsDefaults, settingsHandlers } from "../test/settings";
import { findToast } from "../test/toasts";
import { on } from "../test/v2";
import { youtubeDownload, youtubeFollow } from "../test/youtube";
import { fakeTmdb, openMenu, renderApp } from "./testkit";

const url = "https://youtu.be/aaaaaaaaaa1";

/** YouTube as the server answers for it: the link's show is Test Kids, and Stories is there too. `refuse` fails a download. */
function fakeYouTube({
  refuse,
  gate,
}: { refuse?: string; gate?: Promise<void> } = {}) {
  const { queries } = fakeTmdb();
  const sent: unknown[] = [];
  const looked: string[] = [];
  const followed: unknown[] = [];
  server.use(
    ...settingsHandlers({
      ...settingsDefaults(),
      "root-folders": {
        movies: ["/data/movies"],
        series: ["/data/tv", "/data/kids"],
        music: [],
        from_config_file: false,
      },
    }),
    on(listYoutubeChannels, ({ response }) =>
      response(200).json({
        channels: [
          {
            id: 1,
            youtube_id: "show:1",
            title: "Stories",
            root_folder: "/data/tv",
            folder: "Stories",
            description: "",
            has_poster: false,
            rating: "",
            chosen_rating: null,
            rating_by_hand: false,
            videos: 0,
            size: 0,
            cover_video_id: null,
            added_at: "2026-03-04T00:00:00Z",
          },
        ],
      }),
    ),
    on(lookUpYoutubeLink, ({ request, response }) => {
      looked.push(new URL(request.url).searchParams.get("url") ?? "");
      return response(200).json({ show: "Test Kids" });
    }),
    on(followYoutube, async ({ request, response }) => {
      followed.push(await request.json());
      await gate;
      if (refuse)
        return response("default").json(
          {
            type: "about:blank",
            title: "Conflict",
            status: 409,
            code: "conflict",
            detail: refuse,
          },
          { status: 409 },
        );
      return response(201).json(youtubeFollow());
    }),
    on(addYoutubeDownload, async ({ request, response }) => {
      sent.push(await request.json());
      await gate;
      if (refuse)
        return response("default").json(
          {
            type: "about:blank",
            title: "Unprocessable",
            status: 422,
            code: "invalid",
            detail: refuse,
          },
          { status: 422 },
        );
      return response(201).json(youtubeDownload({ url }));
    }),
  );
  return { sent, followed, looked, queries };
}

const option = (menu: HTMLElement, name: string | RegExp) =>
  within(menu).getByRole("option", { name });

async function paste(text = url, staleTime?: number) {
  renderApp(staleTime);
  const menu = await openMenu();
  await userEvent.paste(text);
  return menu;
}

/** The link's page, its show looked up. */
async function openPage(text = url, staleTime?: number) {
  const menu = await paste(text, staleTime);
  await userEvent.keyboard("{Enter}");
  await within(menu).findByRole("option", { name: /^Show Test Kids/ });
  return menu;
}

const addWithDefaults = () => userEvent.keyboard("{Control>}{Enter}{/Control}");

describe("a YouTube link in the command menu", () => {
  it("is the one row, and never searched for, also when it is cleared", async () => {
    const f = fakeYouTube();
    const menu = await paste("https://www.youtube.com/@test");
    expect(within(menu).getAllByRole("option")).toHaveLength(1);
    expect(option(menu, /^Download from YouTube/)).toHaveTextContent(
      "Channel · its newest 50 videos",
    );
    await Bun.sleep(400); // Longer than the lookup waits for typing to pause
    await userEvent.clear(within(menu).getByRole("combobox"));
    await userEvent.keyboard("padd");
    await waitFor(() => expect(f.queries).toContain("padd"));
    expect(f.queries.filter((q) => q.includes("youtube"))).toEqual([]);
    expect(f.looked).toEqual([]); // Not asked before the page is open
  });

  it("is searched for like any text when the server would not take it", async () => {
    const f = fakeYouTube();
    const text = "https://music.youtube.com/watch?v=aaaaaaaaaa1";
    const menu = await paste(text);
    await waitFor(() => expect(f.queries).toContain(text));
    expect(
      within(menu).queryByRole("option", { name: /^Download from YouTube/ }),
    ).not.toBeInTheDocument();
  });

  it("downloads with the defaults on ⌘↵, and the Toast leads to the progress", async () => {
    const f = fakeYouTube();
    await paste();
    await addWithDefaults();
    await findToast(/YouTube Video queued/);
    expect(f.sent).toEqual([{ url }]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Open" }));
    expect(
      await screen.findByRole("combobox", { name: "Filter Activity" }),
    ).toBeInTheDocument();
  });

  it("opens a page with Enter, and Esc goes back one level at a time", async () => {
    fakeYouTube();
    const menu = await openPage();
    await userEvent.keyboard("{Enter}");
    expect(
      within(menu).getByRole("combobox", { name: "YouTube Video › Show" }),
    ).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(
      within(menu).getByRole("combobox", {
        name: "Filter the choices for YouTube Video",
      }),
    ).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(within(menu).getByRole("combobox", { name: /search/i })).toHaveValue(
      url,
    );
    expect(option(menu, /^Download from YouTube/)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("sends only the choices that were changed", async () => {
    const f = fakeYouTube();
    const menu = await openPage();
    await userEvent.click(option(menu, /^Root Folder/));
    await userEvent.click(option(menu, /^\/data\/kids/));
    await userEvent.click(option(menu, /^Show/));
    await userEvent.click(option(menu, /^Stories/));
    await userEvent.click(option(menu, /^Show Stories/));
    await userEvent.click(option(menu, /^Test Kids/)); // the default again
    await userEvent.click(option(menu, /^Download/));
    await findToast(/YouTube Video queued/);
    expect(f.sent).toEqual([{ url, root_folder: "/data/kids" }]);
  });

  it("follows a channel with the choices made, and the Toast leads to its page", async () => {
    const f = fakeYouTube();
    const link = "https://www.youtube.com/@test";
    const menu = await openPage(link);
    await userEvent.click(option(menu, /^Show/));
    await userEvent.click(option(menu, /^Stories/));
    await userEvent.click(option(menu, /^Follow/));
    expect(within(menu).getAllByRole("option")).toHaveLength(2);
    await userEvent.click(option(menu, /^Also the newest 50 now/));
    await findToast(/Following Test Kids/);
    expect(f.followed).toEqual([
      { url: link, show: "Stories", existing: true },
    ]);
    expect(f.sent).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Open" }));
    expect(location.pathname).toBe("/library/youtube/1");
  });

  it("follows only new videos on Enter, once, and says why the server refused", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      refuse: "Test Kids is followed already",
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    const link = "https://www.youtube.com/playlist?list=PLx";
    const menu = await openPage(link);
    await userEvent.click(option(menu, /^Follow/));
    await userEvent.keyboard("{Enter}{Enter}");
    await waitFor(() =>
      expect(f.followed).toEqual([{ url: link, existing: false }]),
    );
    answer();
    expect(
      await within(menu).findByText("Test Kids is followed already"),
    ).toBeInTheDocument();
  });

  it("finds Follow by typing it, and does not download on Enter", async () => {
    const f = fakeYouTube();
    const menu = await openPage("https://www.youtube.com/@test");
    await userEvent.keyboard("follow");
    expect(within(menu).getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");
    expect(option(menu, /^Only new videos/)).toBeInTheDocument();
    expect(f.sent).toEqual([]);
  });

  it("looks the show up again once the link is followed", async () => {
    const f = fakeYouTube();
    const link = "https://www.youtube.com/playlist?list=PLx";
    const menu = await openPage(link, 10_000); // As the app keeps an answer
    await userEvent.click(option(menu, /^Follow/));
    await userEvent.keyboard("{Enter}");
    await findToast(/Following Test Kids/);
    server.use(
      on(lookUpYoutubeLink, ({ response }) =>
        response(200).json({ show: "Stories" }),
      ),
    );
    const again = await openMenu();
    await userEvent.paste(link);
    await userEvent.keyboard("{Enter}");
    await within(again).findByRole("option", { name: /^Show Stories/ });
    expect(f.followed).toHaveLength(1);
  });

  it("does not offer to follow a video", async () => {
    fakeYouTube();
    const menu = await openPage();
    expect(
      within(menu).queryByRole("option", { name: /^Follow/ }),
    ).not.toBeInTheDocument();
  });

  it("names a new show in the list of shows", async () => {
    const f = fakeYouTube();
    const menu = await openPage();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("stories"); // there is one, so no second is offered
    expect(
      within(menu).queryByRole("option", { name: /^New show/ }),
    ).not.toBeInTheDocument();
    await userEvent.keyboard(" at night{Enter}");
    expect(option(menu, /^Show/)).toHaveTextContent("stories at night");
    await addWithDefaults();
    await findToast(/YouTube Video queued/);
    expect(f.sent).toEqual([{ url, show: "stories at night" }]);
  });

  it("shows on the page why the server refused", async () => {
    fakeYouTube({ refuse: "Choose one of the series Root folders" });
    const menu = await openPage();
    await addWithDefaults();
    expect(
      await within(menu).findByText("Choose one of the series Root folders"),
    ).toBeInTheDocument();
    expect(option(menu, /^Download/)).not.toHaveAttribute("aria-disabled");
  });

  it("says in a Toast why the server refused the defaults", async () => {
    fakeYouTube({ refuse: "Choose one of the series Root folders" });
    await paste();
    await addWithDefaults();
    await findToast(/Choose one of the series Root folders/);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("queues once however often it is pressed, from the row and the page", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    await paste();
    await addWithDefaults();
    await addWithDefaults();
    await userEvent.keyboard("{Enter}");
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toHaveLength(1));
    answer();
    await findToast(/YouTube Video queued/);
    expect(f.sent).toHaveLength(1);
  });

  it("says in a Toast why the server refused once the page is left", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      refuse: "Choose one of the series Root folders",
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    await openPage();
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toHaveLength(1));
    await userEvent.keyboard("{Escape}");
    answer();
    await findToast(/Choose one of the series Root folders/);
  });

  it("queues another link while the first is waiting, and stays open for it", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    const other = "https://youtu.be/aaaaaaaaaa2";
    const menu = await paste();
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toHaveLength(1));
    await userEvent.clear(within(menu).getByRole("combobox"));
    await userEvent.paste(other);
    answer();
    await findToast(/YouTube Video queued/);
    expect(within(menu).getByRole("combobox")).toHaveValue(other);
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toEqual([{ url }, { url: other }]));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("sends a second link while the first is waiting", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    const other = "https://youtu.be/aaaaaaaaaa2";
    const menu = await paste();
    await addWithDefaults();
    await userEvent.clear(within(menu).getByRole("combobox"));
    await userEvent.paste(other);
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toEqual([{ url }, { url: other }]));
    answer();
    // One Toast for each.
    expect(await screen.findAllByText(/YouTube Video queued/)).toHaveLength(2);
  });

  it("names a new show no longer than the server keeps it", async () => {
    fakeYouTube();
    const menu = await openPage();
    await userEvent.keyboard("{Enter}");
    await userEvent.paste("x".repeat(120));
    expect(option(menu, /^New show/)).toHaveTextContent(
      `New show “${"x".repeat(100)}”`,
    );
  });

  it("leaves a menu alone that was opened after the one it was pressed in", async () => {
    let answer: () => void = () => {};
    const f = fakeYouTube({
      gate: new Promise<void>((resolve) => (answer = resolve)),
    });
    await paste();
    await addWithDefaults();
    await waitFor(() => expect(f.sent).toHaveLength(1));
    await userEvent.keyboard("{Escape}");
    await openMenu();
    await userEvent.keyboard("padd");
    answer();
    await findToast(/YouTube Video queued/);
    expect(
      within(screen.getByRole("dialog")).getByRole("combobox"),
    ).toHaveValue("padd");
  });
});

describe("a YouTube link on a phone", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("has a page with Back, a field to name a show and a button that downloads", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const f = fakeYouTube();
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Search" }),
    );
    const menu = await screen.findByRole("dialog", { name: /command menu/i });
    await userEvent.paste("https://www.youtube.com/playlist?list=PLx");
    await userEvent.click(option(menu, /^Download from YouTube/));
    expect(
      within(menu).getByRole("heading", { level: 1, name: "YouTube Playlist" }),
    ).toBeInTheDocument();
    expect(within(menu).queryByRole("combobox")).not.toBeInTheDocument();
    await userEvent.click(option(menu, /^Show/));
    await userEvent.type(within(menu).getByRole("combobox"), "Bedtime");
    await userEvent.click(option(menu, /^New show “Bedtime”/));
    await userEvent.click(
      within(menu).getByRole("button", { name: "Download" }),
    );
    await findToast(/YouTube Playlist queued/);
    expect(f.sent).toEqual([
      { url: "https://www.youtube.com/playlist?list=PLx", show: "Bedtime" },
    ]);
  });
});
