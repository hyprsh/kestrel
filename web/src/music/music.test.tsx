import { lookup } from "@contract/library.ts";
import { rootFolders } from "@contract/settings.ts";
import {
  addAlbum,
  findAlbumOnYoutube,
  getAlbum,
  getAlbumFromYoutube,
  grabAlbumRelease,
  keepSearchingAlbum,
  listAlbumReleases,
  listAlbums,
  removeAlbum,
  searchAlbums,
  updateAlbum,
} from "@contract/music.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import type {
  Album,
  AlbumDetail,
  AlbumRelease,
  FoundAlbum,
  YoutubeAlbum,
} from "../api/music";
import { fakeTmdb, openMenu, renderApp } from "../command/testkit";
import { server } from "../test/server";
import { settingsDefaults, settingsHandlers } from "../test/settings";
import { goTo } from "../test/goTo";
import { findToast, toastRegion } from "../test/toasts";
import { on } from "../test/v2";
import type { Reply } from "@contract/route.ts";
import { fakeQueue, queueItem } from "../test/queue";
import { fakeGrabs, grabEntry } from "../test/grabs";

const album = (over: Partial<Album> = {}): Album => ({
  id: 3,
  mbid: "b",
  artist: "The Examples",
  title: "Paper Boats",
  type: "Album",
  year: 2004,
  tracks: 3,
  added_at: "2026-03-04T00:00:00Z",
  ...over,
});
const found = (over: Partial<FoundAlbum> = {}): FoundAlbum => ({
  mbid: "a",
  artist: "The Examples",
  title: "Tin Cars",
  type: "EP",
  year: 2007,
  album_id: null,
  ...over,
});
const problem = (status: number, detail: string) =>
  [
    { type: "about:blank", title: "x", status, code: "x", detail },
    { status },
  ] as const;

/** Music as the server answers for it. `asked` has every request to it; `patches` what Settings saved. */
function fakeMusic({
  on: isOn = true,
  albums = [album()],
  refuse,
  searched = async () => {},
  adding = async () => {},
  link = null,
  files = null,
  failed = null,
  monitored = true,
  search = { last_at: null, next_at: null, stopped: false },
  releases = [],
  failures = [],
  left = [],
  youtube = [],
}: {
  youtube?: YoutubeAlbum[];
  files?: AlbumDetail["files"];
  failed?: AlbumDetail["failed"];
  monitored?: boolean;
  search?: AlbumDetail["search"];
  releases?: AlbumRelease[];
  failures?: Reply<typeof listAlbumReleases>["failures"];
  /** Files that removing keeps. */
  left?: string[];
  on?: boolean;
  albums?: Album[];
  refuse?: string;
  /** Keep the answers waiting. */
  searched?: () => Promise<void>;
  /** What the server says of a pasted link; without an album for "none". */
  link?: Reply<typeof searchAlbums>["link"];
  adding?: (mbid: string) => Promise<void>;
} = {}) {
  const state = { albums, asked: [] as string[], patches: [] as unknown[] };
  const defaults = settingsDefaults();
  server.use(
    ...settingsHandlers(
      {
        ...defaults,
        "root-folders": {
          ...defaults["root-folders"],
          music: isOn ? ["/data/music"] : [],
        },
      },
      (_, patch) => state.patches.push(patch),
    ),
    on(listAlbums, ({ response }) => {
      state.asked.push("list");
      return response(200).json({ albums: state.albums });
    }),
    on(getAlbum, ({ response }) => {
      state.asked.push("album");
      if (!state.albums[0])
        return response("default").json(...problem(404, "no such Album"));
      const track = {
        disc: 1,
        number: 1,
        title: "Fold",
        artist: "The Examples",
        length_ms: 181_000,
      };
      return response(200).json({
        album: state.albums[0],
        files,
        failed,
        monitored,
        search,
        tracks: [
          track,
          { ...track, number: 2, title: "Float", artist: "Guest" },
          { ...track, disc: 2, title: "Sink", length_ms: null },
        ],
      });
    }),
    on(updateAlbum, async ({ request, response }) => {
      ({ monitored } = await request.json());
      return response(204).empty();
    }),
    on(keepSearchingAlbum, ({ response }) => {
      state.asked.push("keep searching");
      search = { last_at: null, next_at: null, stopped: false };
      return response(204).empty();
    }),
    on(searchAlbums, async ({ request, response }) => {
      state.asked.push(
        `search ${new URL(request.url).searchParams.get("q") ?? ""}`,
      );
      await searched();
      if (refuse) return response("default").json(...problem(502, refuse));
      return response(200).json({
        link,
        albums:
          link === "none"
            ? []
            : [
                found(),
                found({ mbid: "b", title: "Paper Boats", album_id: 3 }),
                found({ mbid: "c", title: "Iron Kites" }),
              ],
      });
    }),
    on(addAlbum, async ({ request, response }) => {
      const { mbid } = await request.json();
      state.asked.push(`add ${mbid}`);
      await adding(mbid);
      const added =
        mbid === "a"
          ? album({ id: 4, mbid, title: "Tin Cars" })
          : album({ id: 5, mbid, title: "Iron Kites" });
      state.albums = [added, ...state.albums];
      return response(201).json(added);
    }),
    on(removeAlbum, ({ request, response }) => {
      state.asked.push(
        `remove ${new URL(request.url).searchParams.get("delete_files")}`,
      );
      state.albums = [];
      return response(200).json({ left });
    }),
    on(listAlbumReleases, ({ response }) => {
      state.asked.push("releases");
      return response(200).json({
        items: releases,
        failures,
        searched_at: "2026-03-04T00:00:00Z",
        indexers_asked: 2,
      });
    }),
    on(findAlbumOnYoutube, ({ response }) => {
      state.asked.push("youtube");
      if (refuse) return response("default").json(...problem(502, refuse));
      return response(200).json({ items: youtube });
    }),
    on(getAlbumFromYoutube, ({ params, response }) => {
      state.asked.push(`get ${params.list_id}`);
      fakeQueue([
        queueItem({
          grab_id: 9,
          title_id: null,
          album: { id: 3, artist: "The Examples", title: "Paper Boats" },
          release_name: "The Examples - Paper Boats (YouTube)",
          from_youtube: true,
        }),
      ]);
      return response(201).json({ grab_id: 9 });
    }),
    on(grabAlbumRelease, async ({ params, request, response }) => {
      const { replaces } = (await request.json())!;
      state.asked.push(
        `grab ${params.release_id}${replaces ? ` in place of ${replaces}` : ""}`,
      );
      if (refuse) return response("default").json(...problem(409, refuse));
      fakeQueue([
        queueItem({
          grab_id: 9,
          title_id: null,
          album: { id: 3, artist: "The Examples", title: "Paper Boats" },
          release_name: releases[0]!.name,
          bytes_total: 100,
          bytes_left: 60,
        }),
      ]);
      return response(201).json({ grab_id: 9 });
    }),
  );
  return state;
}

const openMusic = async () => {
  await goTo("Library");
  await userEvent.click(await screen.findByRole("tab", { name: "Music" }));
};

// Back to the root address, which the next App starts from.
afterEach(() => history.replaceState(null, "", "/"));

describe("with Music off", () => {
  it("nothing of it shows and nothing is asked", async () => {
    fakeTmdb();
    const { asked } = fakeMusic({ on: false });
    renderApp();
    await goTo("Library");
    await screen.findByRole("tab", { name: "YouTube" });
    const menu = await openMenu();
    for (const text of [/music/i, /album/i])
      expect(document.body.textContent).not.toMatch(text);
    await userEvent.type(within(menu).getByRole("combobox"), "paddington");
    await within(menu).findByRole("option", { name: /^Paddington 2014/ });
    // Longer than the pause after which albums are searched.
    await new Promise((done) => setTimeout(done, 900));
    expect(within(menu).getByRole("combobox")).toHaveAttribute(
      "placeholder",
      "Search, add a Title, paste a YouTube link, run a command…",
    );
    expect(document.body.textContent).not.toMatch(/music|album/i);
    const combobox = within(menu).getByRole("combobox");
    await userEvent.clear(combobox);
    await userEvent.click(combobox);
    await userEvent.paste("https://open.spotify.com/track/1");
    await new Promise((done) => setTimeout(done, 900));
    expect(document.body.textContent).not.toMatch(/album/i);
    expect(asked).toEqual([]);
  });

  it("an album's address leads to the list", async () => {
    fakeTmdb();
    const { asked } = fakeMusic({ on: false });
    history.replaceState(null, "", "/library/music/3");
    renderApp();
    await screen.findByRole("tab", { name: "YouTube" });
    expect(screen.queryByRole("tab", { name: "Music" })).toBeNull();
    expect(screen.queryByText("Paper Boats")).toBeNull();
    expect(asked).toEqual([]);
    // The list is there, and so are its keys.
    await screen.findByRole("option", { name: /Paddington/ });
    await userEvent.keyboard("j{Enter}");
    await waitFor(() => expect(location.pathname).toMatch(/^\/library\/\d+$/));
  });

  it("the download client's form does not show its category", async () => {
    fakeMusic({ on: false });
    renderApp();
    await goTo("Settings");
    await userEvent.click(
      await screen.findByRole("link", { name: "Downloads" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Add Download Client…" }),
    );
    await screen.findByLabelText("Series category");
    expect(screen.queryByLabelText("Music category")).toBeNull();
  });
});

it("a music folder in Settings turns it on and says what SABnzbd needs", async () => {
  const { patches } = fakeMusic({ on: false });
  renderApp();
  await goTo("Settings");
  await userEvent.click(await screen.findByRole("link", { name: "Library" }));
  const folders = within(
    await screen.findByRole("region", { name: "Root folders" }),
  );
  expect(await folders.findByText(/so Music is off/)).toBeInTheDocument();
  await userEvent.click(
    folders.getByRole("button", { name: "Edit Root Folders" }),
  );
  await userEvent.click(
    folders.getByRole("button", { name: "Add Music folder" }),
  );
  await userEvent.type(folders.getByLabelText("Music folder 1"), "/data/music");
  await userEvent.click(
    folders.getByRole("button", { name: "Save Root Folders" }),
  );
  await folders.findByRole("button", { name: "Edit Root Folders" });
  expect(patches).toEqual([
    expect.objectContaining({ music: ["/data/music"] }),
  ]);
  expect(
    await folders.findByText(/SABnzbd needs the category “music”/),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("link", { name: "Downloads" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "Add Download Client…" }),
  );
  expect(await screen.findByLabelText("Music category")).toHaveValue("music");
});

it("taking the music folder away hides the albums at once", async () => {
  fakeMusic();
  renderApp();
  await goTo("Library");
  await screen.findByRole("button", { name: /Paper Boats/ });
  await goTo("Settings");
  await userEvent.click(await screen.findByRole("link", { name: "Library" }));
  const folders = within(
    await screen.findByRole("region", { name: "Root folders" }),
  );
  await userEvent.click(
    await folders.findByRole("button", { name: "Edit Root Folders" }),
  );
  await userEvent.click(
    folders.getByRole("button", { name: "Remove Music folder 1" }),
  );
  await userEvent.click(
    folders.getByRole("button", { name: "Save Root Folders" }),
  );
  await folders.findByText(/so Music is off/);
  await goTo("Library");
  await screen.findByRole("tab", { name: "YouTube" });
  expect(screen.queryByRole("button", { name: /Paper Boats/ })).toBeNull();
  expect(screen.queryByText("Music")).toBeNull();
});

describe("the Music tab", () => {
  it("lists the albums, narrows them and opens one's tracks", async () => {
    fakeMusic({ albums: [album(), album({ id: 5, title: "Sand" })] });
    renderApp();
    await openMusic();
    const list = await screen.findByRole("list", { name: "Albums" });
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    await userEvent.type(
      screen.getByLabelText("Filter the Library"),
      " examples boats",
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Albums" })).getAllByRole(
          "button",
        ),
      ).toHaveLength(1),
    );
    await userEvent.click(screen.getByRole("button", { name: /Paper Boats/ }));
    const page = await screen.findByRole("region", { name: "Paper Boats" });
    expect(location.pathname).toBe("/library/music/3");
    const first = within(page).getByRole("list", { name: "Disc 1" });
    expect(
      within(first)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["1Fold3:01", "2FloatGuest3:01"]);
    expect(
      within(page).getByRole("list", { name: "Disc 2" }),
    ).toHaveTextContent(/^1Sink$/);
  });

  it("an album can be removed after a question", async () => {
    const { asked } = fakeMusic();
    history.replaceState(null, "", "/library/music/3");
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Album actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Remove Album" }),
    );
    expect(asked).not.toContain("remove false");
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove Album",
      }),
    );
    await waitFor(() => expect(asked).toContain("remove false"));
    await waitFor(() => expect(location.pathname).toBe("/library"));
    await screen.findByRole("tab", { name: "Music" });
    history.back();
    expect(
      await screen.findByText("This album is not in the Library."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Fold")).toBeNull();
  });

  it("without an album leads to the command menu, and has no form", async () => {
    fakeMusic({ albums: [] });
    renderApp();
    await openMusic();
    await userEvent.click(
      await screen.findByRole("button", { name: "Add Album" }),
    );
    expect(
      await screen.findByRole("combobox", {
        name: "Search a Movie, Series or album to add",
      }),
    ).toBeInTheDocument();
  });
});

describe("getting an album", () => {
  const release = (over: Partial<AlbumRelease> = {}): AlbumRelease => ({
    id: "r1",
    name: "The_Examples-Paper_Boats-CD-FLAC-2004-GRP",
    indexer: "NZBgeek",
    indexer_id: 1,
    size: 300 * 1024 ** 2,
    published_at: null,
    quality: "flac",
    extra: "",
    blocked: false,
    grabs: 3,
    info_url: "",
    ...over,
  });
  const open = async (options: Parameters<typeof fakeMusic>[0] = {}) => {
    const state = fakeMusic(options);
    history.replaceState(null, "", "/library/music/3");
    renderApp();
    return {
      ...state,
      page: within(await screen.findByRole("region", { name: "Paper Boats" })),
    };
  };
  const waiting = (reason: string) =>
    fakeGrabs([
      grabEntry({
        grab_id: 6,
        title_id: null,
        album: { id: 3, artist: "The Examples", title: "Paper Boats" },
        state: "importing",
        stalled: {
          reason,
          since: "2026-03-04T00:00:00Z",
          next_at: null,
        },
      }),
    ]);

  it("searches only when asked, says what a Release is, grabs one and shows its download", async () => {
    const { page, asked } = await open({
      releases: [
        release(),
        release({
          id: "r2",
          name: "other",
          quality: "low",
          extra: "live",
          blocked: true,
        }),
      ],
      failures: [
        { indexer_id: 2, indexer: "Slow", code: "x", message: "timed out" },
      ],
    });
    const button = await page.findByRole("button", { name: "Search Releases" });
    expect(asked).not.toContain("releases");
    await userEvent.click(button);
    const list = await page.findByRole("list", { name: "Releases" });
    const [first, second] = within(list).getAllByRole("listitem");
    expect(first).toHaveTextContent(/FLAC 16-bit.*300 MB · NZBgeek/);
    expect(second).toHaveTextContent("MP3 below 320");
    expect(second).toHaveTextContent(
      "On the Blocklist · May be another album: “live”",
    );
    expect(page.getByText("Slow: timed out")).toBeInTheDocument();
    await userEvent.click(
      within(first!).getByRole("button", { name: /^Grab/ }),
    );
    expect(asked).toContain("grab r1");
    expect(await page.findByText("Downloading · 40%")).toBeInTheDocument();
    expect(page.queryByRole("list", { name: "Releases" })).toBeNull();
    // The keys go on working, and a Release that failed is not offered again from the old list.
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Paper Boats" }),
    );
    await userEvent.click(
      page.getByRole("button", { name: "Cancel Download" }),
    );
    await page.findByRole("button", { name: "Search Releases" });
    expect(page.queryByRole("list", { name: "Releases" })).toBeNull();
  });

  it("says why a Release could not be grabbed", async () => {
    const refuse = "The album is there already: /data/music/x";
    const { page } = await open({ releases: [release()], refuse });
    await userEvent.click(
      await page.findByRole("button", { name: "Search Releases" }),
    );
    await userEvent.click(await page.findByRole("button", { name: /^Grab/ }));
    await findToast(/The album is there already: \/data\/music\/x/);
  });

  it("an Import that waits says what to do, and can be retried or discarded", async () => {
    const state = waiting(
      "/data/music/The Examples/Paper Boats is there already",
    );
    const { page } = await open();
    expect(
      await page.findByText(/Paper Boats is there already/),
    ).toBeInTheDocument();
    expect(page.getByText(/move that folder away and retry/)).toBeVisible();
    expect(page.queryByRole("button", { name: "Search Releases" })).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Retry Now" }));
    await findToast(/Trying again/);
    expect(state.sent).toEqual(["retry 6"]);
    await userEvent.click(page.getByRole("button", { name: "Discard…" }));
    state.grabs = [];
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Discard",
      }),
    );
    expect(
      await page.findByRole("button", { name: "Search Releases" }),
    ).toBeInTheDocument();
    expect(state.sent).toEqual(["retry 6", "discard 6"]);
  });

  it("another Release can be grabbed in place of the one that waits", async () => {
    const state = waiting("not the tracks of this album: 2 of 9 fit");
    const name = state.grabs[0]!.release_name;
    const { page, asked } = await open({
      releases: [release({ name }), release({ id: "r2", name: "other" })],
    });
    await userEvent.click(
      await page.findByRole("button", { name: "Search Releases" }),
    );
    const list = await page.findByRole("list", { name: "Releases" });
    const [same, other] = within(list).getAllByRole("listitem");
    expect(same).toHaveTextContent("This is the download that waits");
    expect(other).not.toHaveTextContent("This is the download that waits");
    expect(page.getByText(/discards the download that waits/)).toBeVisible();
    await userEvent.click(
      within(other!).getByRole("button", { name: "Grab Instead other" }),
    );
    expect(await page.findByText("Downloading · 40%")).toBeInTheDocument();
    expect(asked).toContain("grab r2 in place of 6");
  });

  it("the Library shows which album waits for a person", async () => {
    waiting("no music files");
    fakeMusic();
    renderApp();
    await openMusic();
    expect(
      await screen.findByRole("button", { name: /Paper Boats/ }),
    ).toHaveTextContent("Needs you");
  });

  it("a failed download says why, and another Release can be grabbed", async () => {
    const { page } = await open({
      failed: {
        release_name: "bad-one",
        failure: "broken_file",
        message: null,
        at: "2026-03-04T00:00:00Z",
      },
    });
    expect(await page.findByRole("alert")).toHaveTextContent(
      /one of its files is broken\.bad-one/,
    );
    expect(
      page.getByRole("button", { name: "Search Releases" }),
    ).toBeInTheDocument();
  });

  it("says when the first search is, when a cancel put it off", async () => {
    const { page } = await open({
      search: {
        last_at: null,
        next_at: new Date(Date.now() + 5 * 3_600_000).toISOString(),
        stopped: false,
      },
    });
    expect(
      await page.findByText(/^Kestrel searches for it by itself/),
    ).toHaveTextContent(
      "Kestrel searches for it by itself · next search in 5 h",
    );
  });

  it("says when Kestrel searches by itself, which can be switched off", async () => {
    const inHours = (h: number) =>
      new Date(Date.now() + h * 3_600_000).toISOString();
    const { page } = await open({
      search: { last_at: inHours(-2), next_at: inHours(5), stopped: false },
    });
    const line = await page.findByText(/^Kestrel searches for it by itself/);
    expect(line).toHaveTextContent(
      "Last searched 2 h ago · next search in 5 h",
    );
    const button = page.getByRole("button", { name: "Monitored" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(button);
    expect(
      await page.findByRole("button", { name: "Not monitored" }),
    ).toBeInTheDocument();
    expect(page.queryByText(/^Kestrel searches for it by itself/)).toBeNull();
    expect(
      page.getByRole("button", { name: "Search Releases" }),
    ).toBeInTheDocument();
  });

  it("asks a person after three Releases that were no good", async () => {
    const { page, asked } = await open({
      search: {
        last_at: "2026-03-04T00:00:00Z",
        next_at: "2026-03-04T00:00:00Z",
        stopped: true,
      },
    });
    expect(
      await page.findByText("Kestrel tried 3 Releases and none fit"),
    ).toBeVisible();
    expect(
      page.getByRole("button", { name: "Search Releases" }),
    ).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Keep Searching" }));
    expect(await page.findByText(/The first search starts soon/)).toBeVisible();
    expect(asked).toContain("keep searching");
  });

  it("a filed album shows its quality and folder, and its files go only when ticked", async () => {
    const { page, asked } = await open({
      files: {
        folder: "/data/music/The Examples/Paper Boats",
        size: 300 * 1024 ** 2,
        codec: "mp3",
        bitrate: 319_900,
        bit_depth: 0,
      },
      left: ["/data/music/The Examples/Paper Boats/01 - Fold.mp3"],
    });
    expect(
      await page.findByText(/3 tracks · MP3 320 kbit\/s · 300 MB/),
    ).toBeInTheDocument();
    expect(
      page.getByText("/data/music/The Examples/Paper Boats"),
    ).toBeInTheDocument();
    expect(page.queryByRole("button", { name: "Search Releases" })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "Album actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Remove Album" }),
    );
    const dialog = () => within(screen.getByRole("alertdialog"));
    const box = () =>
      dialog().getByRole("checkbox", { name: "Also delete files" });
    await screen.findByRole("alertdialog");
    expect(box()).not.toBeChecked();
    await userEvent.click(box());
    // A tick is for this time only.
    await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await userEvent.click(
      screen.getByRole("button", { name: "Album actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Remove Album" }),
    );
    await screen.findByRole("alertdialog");
    expect(box()).not.toBeChecked();
    await userEvent.click(box());
    await userEvent.click(
      dialog().getByRole("button", { name: "Remove Album" }),
    );
    await waitFor(() => expect(asked).toContain("remove true"));
    await findToast(/Kept 1 file of Paper Boats/);
  });
});

describe("an album from YouTube", () => {
  const track = (
    title: string,
    over: Partial<YoutubeAlbum["tracks"][number]> = {},
  ) => ({
    title,
    length_ms: 181_000,
    problem: null,
    expected_ms: null,
    ...over,
  });
  const whole: YoutubeAlbum = {
    id: "OLAK5uy_x",
    title: "Paper Boats",
    artist: "The Examples",
    fits: true,
    tracks: [track("Fold"), track("Float"), track("Sink")],
    missing: [],
  };
  const open = async (options: Parameters<typeof fakeMusic>[0]) => {
    const { asked } = fakeMusic(options);
    history.replaceState(null, "", "/library/music/3");
    renderApp();
    const page = within(
      await screen.findByRole("region", { name: "Paper Boats" }),
    );
    return { asked, page };
  };
  const look = async (page: ReturnType<typeof within>) =>
    userEvent.click(
      await page.findByRole("button", { name: "Get from YouTube…" }),
    );

  it("is looked for and downloaded only when a person says so, who is told that it is lossy", async () => {
    const { page, asked } = await open({ youtube: [whole] });
    await page.findByRole("button", { name: "Get from YouTube…" });
    expect(asked).not.toContain("youtube");
    await look(page);
    const found = within(
      await page.findByRole("group", { name: "Paper Boats" }),
    );
    expect(found.getAllByRole("listitem")[0]).toHaveTextContent("Fold3:01");
    expect(found.getByText(/The sound is lossy/)).toBeInTheDocument();

    const ask = () =>
      userEvent.click(found.getByRole("button", { name: "Download…" }));
    await ask();
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByText(/does not look for a better copy by itself/),
    ).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(asked.filter((a) => a.startsWith("get"))).toEqual([]);

    await ask();
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Download",
      }),
    );
    await page.findByRole("region", { name: "Download" });
    expect(asked).toContain("get OLAK5uy_x");
  });

  it("says what is wrong with one that is not the same, and offers no download", async () => {
    const { page } = await open({
      youtube: [
        {
          ...whole,
          fits: false,
          tracks: [
            track("Fold"),
            track("Float", { problem: "length", expected_ms: 60_000 }),
            track("Extra", { problem: "other" }),
          ],
          missing: [{ title: "Sink", length_ms: null }],
        },
      ],
    });
    await look(page);
    const wrong = within(
      await page.findByRole("list", { name: "What is different" }),
    );
    expect(wrong.getAllByRole("listitem").map((l) => l.textContent)).toEqual([
      "Missing: Sink",
      "Another length: Float, 3:01 instead of 1:00",
      "Not on this album: Extra",
    ]);
    expect(page.queryByRole("button", { name: "Download…" })).toBeNull();
  });

  it("says that there is none", async () => {
    const { page } = await open({ youtube: [] });
    await look(page);
    await page.findByText("YouTube has no album like this one.");
  });

  it("says why YouTube could not be asked", async () => {
    const { page } = await open({ refuse: "yt-dlp is not installed" });
    await look(page);
    await page.findByText("yt-dlp is not installed");
  });

  it("is not offered for an album that is there", async () => {
    const { page } = await open({
      files: {
        folder: "/data/music/The Examples/Paper Boats",
        size: 1,
        codec: "aac",
        bitrate: 130_000,
        bit_depth: 0,
      },
      search: null,
    });
    await page.findByText("/data/music/The Examples/Paper Boats");
    expect(page.queryByRole("button", { name: /YouTube/ })).toBeNull();
  });
});

describe("the command menu", () => {
  const search = async (options: Parameters<typeof fakeMusic>[0] = {}) => {
    fakeTmdb();
    const state = fakeMusic(options);
    renderApp();
    const menu = await openMenu();
    await userEvent.type(within(menu).getByRole("combobox"), "tin cars");
    return { ...state, state, menu: within(menu) };
  };

  it("finds albums after the Titles, adds one from its page and opens it", async () => {
    const { menu, asked } = await search();
    // TMDB's results do not wait for MusicBrainz.
    await menu.findByRole("option", { name: /^Paddington 2014/ });
    expect(asked.filter((a) => a.startsWith("search"))).toEqual([]);
    const row = await menu.findByRole("option", { name: /^Tin Cars 2007/ });
    expect(row.querySelector("img")).toHaveAttribute(
      "src",
      "https://coverartarchive.org/release-group/a/front-250",
    );
    expect(asked.filter((a) => a.startsWith("search"))).toEqual([
      "search tin cars",
    ]);
    expect(
      menu.getByRole("option", { name: /^Paper Boats 2004|^Paper Boats/ }),
    ).toHaveTextContent("In Library");
    const names = menu.getAllByRole("option").map((o) => o.textContent ?? "");
    expect(names.findIndex((n) => n.startsWith("Tin Cars"))).toBeGreaterThan(
      names.findIndex((n) => n.startsWith("Breaking Bad")),
    );
    await userEvent.click(row);
    await userEvent.click(
      await menu.findByRole("option", { name: /^Add Album/ }),
    );
    await findToast(/Added Tin Cars/);
    expect(asked).toContain("add a");
    expect(screen.queryByRole("dialog", { name: /command menu/i })).toBeNull();
    await userEvent.click(
      within(await toastRegion()).getByRole("button", { name: "Open" }),
    );
    await waitFor(() => expect(location.pathname).toBe("/library/music/4"));
  });

  it("⌘↵ adds an album at once", async () => {
    const { menu, asked } = await search();
    await menu.findByRole("option", { name: /^Tin Cars 2007/ });
    const combobox = menu.getByRole("combobox");
    const active = () =>
      document.getElementById(
        combobox.getAttribute("aria-activedescendant") ?? "",
      )?.textContent ?? "";
    for (let i = 0; i < 20 && !active().startsWith("Tin Cars"); i++)
      await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await findToast(/Added Tin Cars/);
    expect(asked.filter((a) => a.startsWith("add"))).toEqual(["add a"]);
  });

  /** Moves to a row and presses ⌘↵ there. */
  const addAtOnce = async (menu: ReturnType<typeof within>, name: string) => {
    const combobox = menu.getByRole("combobox");
    const active = () =>
      document.getElementById(
        combobox.getAttribute("aria-activedescendant") ?? "",
      )?.textContent ?? "";
    for (let i = 0; i < 20 && !active().startsWith(name); i++)
      await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
  };

  it("adding asks MusicBrainz for no second search", async () => {
    const { menu, asked } = await search();
    await menu.findByRole("option", { name: /^Tin Cars 2007/ });
    await addAtOnce(menu, "Tin Cars");
    await findToast(/Added Tin Cars/);
    expect(asked.filter((a) => a.startsWith("search"))).toHaveLength(1);
  });

  it("adds a second album while the first is on its way, and leaves a menu in use open", async () => {
    const wait = Promise.withResolvers<void>();
    const { menu, asked } = await search({ adding: () => wait.promise });
    await menu.findByRole("option", { name: /^Tin Cars 2007/ });
    await addAtOnce(menu, "Tin Cars");
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    await addAtOnce(menu, "Iron Kites");
    await waitFor(() =>
      expect(asked.filter((a) => a.startsWith("add"))).toEqual([
        "add a",
        "add c",
      ]),
    );
    await userEvent.type(menu.getByRole("combobox"), " x");
    wait.resolve();
    await findToast(/Added Tin Cars/);
    expect(menu.getByRole("combobox")).toHaveValue("tin cars x");
  });

  it("opens an album from a Title's Manual search at its own address", async () => {
    fakeTmdb();
    fakeMusic();
    history.replaceState(null, "", "/library/1/search?version=11");
    renderApp();
    const menu = within(await openMenu());
    await userEvent.type(menu.getByRole("combobox"), "paper boats");
    await userEvent.click(
      await menu.findByRole("option", { name: /^Paper Boats/ }),
    );
    await screen.findByRole("region", { name: "Paper Boats" });
    expect(location.pathname).toBe("/library/music/3");
    expect(location.search).toBe("");
  });

  const paste = async (
    text: string,
    options: Parameters<typeof fakeMusic>[0] = {},
  ) => {
    fakeTmdb();
    const { asked } = fakeMusic(options);
    renderApp();
    const menu = within(await openMenu());
    await userEvent.click(menu.getByRole("combobox"));
    await userEvent.paste(text);
    return { menu, asked };
  };
  const spotify = "https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa";

  it("finds the album of a pasted link and nothing else, and adds it", async () => {
    const { menu, asked } = await paste(spotify, { link: "known" });
    await userEvent.click(
      await menu.findByRole("option", { name: /^Tin Cars 2007/ }),
    );
    await userEvent.click(
      await menu.findByRole("option", { name: /^Add Album/ }),
    );
    await findToast(/Added Tin Cars/);
    expect(asked).toContain(`search ${spotify}`);
  });

  it("sends TMDB no link to an album before it knows whether Music is on", async () => {
    fakeTmdb();
    fakeMusic({ link: "known" });
    const settings = Promise.withResolvers<void>();
    const sent: string[] = [];
    server.use(
      on(rootFolders.get, async ({ response }) => {
        await settings.promise;
        return response(200).json({
          ...settingsDefaults()["root-folders"],
          music: ["/data/music"],
        });
      }),
      on(lookup, ({ request, response }) => {
        sent.push(new URL(request.url).search);
        return response(200).json({ items: [], did_you_mean: null });
      }),
    );
    renderApp();
    const menu = within(await openMenu());
    await userEvent.click(menu.getByRole("combobox"));
    await userEvent.paste(spotify);
    await new Promise((done) => setTimeout(done, 500));
    settings.resolve();
    await menu.findByRole("option", { name: /^Tin Cars 2007/ });
    expect(sent).toEqual([]);
  });

  it("says when a link is unknown, or is not to an album", async () => {
    const { menu, asked } = await paste(spotify, { link: "named" });
    await menu.findByRole("option", { name: /does not know this link/ });
    expect(menu.getAllByRole("option")).toHaveLength(4);
    const combobox = menu.getByRole("combobox");
    await userEvent.clear(combobox);
    await userEvent.paste("https://open.spotify.com/track/1");
    await menu.findByRole("option", { name: /Only links to albums work/ });
    expect(menu.getAllByRole("option")).toHaveLength(1);
    await new Promise((done) => setTimeout(done, 900));
    expect(asked.filter((a) => a.startsWith("search"))).toHaveLength(1);
  });

  it("asks for the name when no album is found for a link", async () => {
    const { menu } = await paste(spotify, { link: "none" });
    expect(
      await menu.findByRole("option", { name: /No album found for this link/ }),
    ).toHaveTextContent("Type the artist and the album instead");
  });

  it("does not say that there is nothing while it still searches", async () => {
    const answer = Promise.withResolvers<void>();
    fakeTmdb();
    fakeMusic({ searched: () => answer.promise });
    renderApp();
    const menu = within(await openMenu());
    await userEvent.type(menu.getByRole("combobox"), "qqqzzz");
    await menu.findByRole("option", { name: /Searching MusicBrainz/ });
    await new Promise((done) => setTimeout(done, 1200));
    expect(menu.queryByText(/No results/)).toBeNull();
    answer.resolve();
    await menu.findByRole("option", { name: /^Tin Cars 2007/ });
  });

  it("says so when MusicBrainz is busy, and keeps the Titles", async () => {
    const { menu } = await search({ refuse: "MusicBrainz is busy" });
    expect(
      await menu.findByRole("option", { name: /No albums for now/ }),
    ).toHaveTextContent("MusicBrainz is busy");
    expect(
      menu.getByRole("option", { name: /^Paddington 2014/ }),
    ).toBeInTheDocument();
  });
});
