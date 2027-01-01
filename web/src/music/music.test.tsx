import {
  addAlbum,
  getAlbum,
  listAlbums,
  removeAlbum,
  searchAlbums,
} from "@contract/music.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import type { Album, FoundAlbum } from "../api/music";
import { fakeTmdb, openMenu, renderApp } from "../command/testkit";
import { server } from "../test/server";
import { settingsDefaults, settingsHandlers } from "../test/settings";
import { goTo } from "../test/goTo";
import { findToast, toastRegion } from "../test/toasts";
import { on } from "../test/v2";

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
}: {
  on?: boolean;
  albums?: Album[];
  refuse?: string;
  /** Keep the answers waiting. */
  searched?: () => Promise<void>;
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
        album: state.albums[0]!,
        tracks: [
          track,
          { ...track, number: 2, title: "Float", artist: "Guest" },
          { ...track, disc: 2, title: "Sink", length_ms: null },
        ],
      });
    }),
    on(searchAlbums, async ({ request, response }) => {
      state.asked.push(
        `search ${new URL(request.url).searchParams.get("q") ?? ""}`,
      );
      await searched();
      if (refuse) return response("default").json(...problem(502, refuse));
      return response(200).json({
        albums: [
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
    on(removeAlbum, ({ response }) => {
      state.asked.push("remove");
      state.albums = [];
      return response(200).json({ left: [] });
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
    expect(asked).not.toContain("remove");
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Remove Album",
      }),
    );
    await waitFor(() => expect(asked).toContain("remove"));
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
