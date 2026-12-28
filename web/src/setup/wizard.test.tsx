import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { listProfiles } from "@contract/profiles.ts";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { fakeSetup } from "../test/fakeSetup";
import { rootFolders } from "@contract/settings.ts";
import { settingsDefaults, settingsHandlers } from "../test/settings";
import { on } from "../test/v2";
import {
  profile,
  profileList,
  versionDefaultsHandlers,
} from "../test/profiles";
import { findToast } from "../test/toasts";
import {
  getAdoption,
  listAdoptionRows,
  scanAdoption,
} from "@contract/adoption.ts";
import type { Adoption } from "../api/adoption";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

/** The settings with real behaviour for the Root folders; a save naming a missing folder is refused. */
function fakeSettings(
  onSave?: (body: unknown) => void,
  folders: { movies?: string[]; series?: string[] } = {},
) {
  const documents = settingsDefaults();
  documents["root-folders"] = { ...documents["root-folders"], ...folders };
  server.use(
    on(rootFolders.patch, async ({ request, response }) => {
      const body = await request.json();
      onSave?.(body);
      const bad = body.movies?.findIndex((p) => p.includes("missing"));
      if (bad !== undefined && bad >= 0) {
        return response("default").json(
          {
            type: "about:blank",
            title: "unprocessable entity",
            status: 422,
            code: "validation",
            detail: "This folder does not exist",
            errors: [
              {
                field: `movies[${bad}]`,
                code: "not_found",
                message: "This folder does not exist",
              },
            ],
          },
          { status: 422 },
        );
      }
      documents["root-folders"] = { ...documents["root-folders"], ...body };
      return response(200).json(documents["root-folders"]);
    }),
    ...settingsHandlers(documents),
  );
}

/** A GET /adoption that is idle until the scan is posted, then holds one planned Series. */
function fakeAdoption() {
  const state = { scans: 0 };
  const plan = (): Adoption => ({
    state: state.scans > 0 ? "planned" : "idle",
    progress: { done: 0, total: 0, current: null },
    summary: {
      matched: state.scans > 0 ? 1 : 0,
      needs_choice: 0,
      skipped: 0,
      duplicate: 0,
      replacement: 0,
      adopting: state.scans > 0 ? 1 : 0,
    },
    revision: 1,
    error: null,
    scanned_at: null,
    monitor: "all",
    result: null,
  });
  server.use(
    on(getAdoption, ({ response }) => response(200).json(plan())),
    on(scanAdoption, ({ response }) => {
      state.scans++;
      return response(202).json(plan());
    }),
    on(listAdoptionRows, ({ response }) =>
      response(200).json({
        items: [
          {
            id: 1,
            kind: "series",
            status: "matched",
            skip_reason: null,
            entry: "/data/media/tv/Breaking Bad",
            ticked: true,
            match: {
              tmdb_id: 1396,
              tvdb_id: 81189,
              title: "Breaking Bad",
              year: 2008,
              title_id: null,
              has_poster: false,
              source: "tag",
              folder: "Breaking Bad (2008) {tvdb-81189}",
            },
            candidates: [],
            files: [],
            monitor: null,
            outcome: null,
            error: null,
          },
        ],
        next_cursor: null,
        total: 1,
        counts: {
          matched: 1,
          needs_choice: 0,
          skipped: 0,
          duplicate: 0,
          replacement: 0,
          adopting: 1,
        },
      }),
    ),
  );
  return state;
}

describe("the wizard", () => {
  it("ends with an optional Adopt step that scans and leads into the review", async () => {
    fakeSettings();
    fakeSetup();
    const adoption = fakeAdoption();
    renderApp();

    const adopt = await screen.findByRole("region", {
      name: /Adopt existing library/,
    });
    await userEvent.click(
      await within(adopt).findByRole("button", {
        name: /scan for unmanaged files/i,
      }),
    );

    expect(adoption.scans).toBe(1);
    expect(
      await within(adopt).findByLabelText("Adopt Breaking Bad (2008)"),
    ).toBeChecked();
    expect(
      within(adopt).getByRole("button", { name: "Discard Plan" }),
    ).toBeEnabled();
  });

  it("opens finished sections as one-line summaries and the rest as forms", async () => {
    fakeSettings();
    fakeSetup({ language: "done" });
    renderApp();

    const language = await screen.findByRole("region", {
      name: "Primary Language",
    });
    expect(await within(language).findByText(/English/)).toBeInTheDocument(); // the summary
    expect(
      within(language).queryByLabelText("Release-date country"),
    ).not.toBeInTheDocument(); // the form is folded
    expect(
      within(language).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();

    const roots = screen.getByRole("region", { name: "Root folders" });
    expect(await within(roots).findByLabelText("Movies folder 1")).toHaveValue(
      "/data/media/movies",
    ); // todo: open, prefilled
    expect(within(roots).getByLabelText("Series folder 1")).toHaveValue(
      "/data/media/tv",
    );

    await userEvent.click(
      within(language).getByRole("button", { name: "Edit" }),
    );
    expect(
      await within(language).findByLabelText("Release-date country"),
    ).toHaveValue("US");
  });

  it("orders the sections and ends with the optional Adopt step and the Summary", async () => {
    fakeSettings();
    fakeSetup();
    fakeAdoption();
    renderApp();
    await screen.findByRole("region", { name: "Root folders" });
    const titles = () =>
      screen
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent?.replace(/^\d+/, ""));
    await waitFor(() =>
      expect(titles()).toEqual([
        "Account",
        "Primary Language",
        "Download client",
        "Indexer",
        "Root folders",
        "Version defaults",
        "Profiles",
        "Adopt existing library",
        "Summary",
      ]),
    );
  });

  it("folds a section once it is saved", async () => {
    const setup = fakeSetup();
    fakeSettings(() => {
      setup.sections.root_folders = "done";
    });
    renderApp();
    const roots = await screen.findByRole("region", { name: "Root folders" });
    await userEvent.click(
      await within(roots).findByRole("button", { name: "Save Root Folders" }),
    );
    await waitFor(() =>
      expect(
        within(roots).queryByLabelText("Movies folder 1"),
      ).not.toBeInTheDocument(),
    );
    expect(
      within(roots).getByText(/\/data\/media\/movies/),
    ).toBeInTheDocument();
  });

  it("Finish Setup lists every missing section and lets the admin through once none is missing", async () => {
    fakeSettings();
    const setup = fakeSetup({ language: "done", version_defaults: "done" });
    renderApp();

    await userEvent.click(
      await screen.findByRole("button", { name: "Finish Setup" }),
    );
    expect(screen.getByRole("separator")).toBeInTheDocument(); // divides the sections from Finish
    const missing = await screen.findByRole("alert");
    expect(
      within(missing)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Download client", "Indexer", "Root folders"]);
    expect(
      screen.queryByRole("button", { name: "Overview" }),
    ).not.toBeInTheDocument(); // still in the wizard

    setup.sections.download_client =
      setup.sections.indexer =
      setup.sections.root_folders =
        "done";
    await userEvent.click(screen.getByRole("button", { name: "Finish Setup" }));
    expect(
      await screen.findByRole("button", { name: "Overview" }),
    ).toBeInTheDocument(); // the shell
  });

  it("is what an admin with unfinished setup gets back to after logging in", async () => {
    fakeSettings();
    fakeSetup({ language: "done" });
    renderApp();
    expect(
      await screen.findByRole("heading", { name: "Root folders" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Overview" }),
    ).not.toBeInTheDocument();
  });
});

describe("running setup again", () => {
  it("opens from Settings with the account already done and every other section as a summary", async () => {
    fakeSettings();
    const setup = fakeSetup(
      {
        language: "done",
        download_client: "done",
        indexer: "done",
        root_folders: "done",
        version_defaults: "done",
      },
      true,
    );
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(await screen.findByRole("link", { name: "General" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Run Setup Again…" }),
    );

    const account = await screen.findByRole("region", { name: "Account" });
    expect(
      within(account).queryByLabelText("Password"),
    ).not.toBeInTheDocument();
    expect(
      within(account).getByText(/admin account exists/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create Account" }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Back to Kestrel" }),
    );
    expect(
      await screen.findByRole("button", { name: "Overview" }),
    ).toBeInTheDocument();
    expect(setup.finishCalls).toBe(0);
  });
});

describe("Root folders", () => {
  const open = async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(await screen.findByRole("link", { name: "Library" }));
    return screen.findByRole("region", { name: "Root folders" });
  };
  const edit = async (section: HTMLElement) => {
    await userEvent.click(
      await within(section).findByRole("button", { name: "Edit Root Folders" }),
    );
    return section;
  };

  it("read as a list per kind with the default marked, and edit on demand", async () => {
    fakeSettings(undefined, {
      movies: ["/data/media/movies", "/data/media/more"],
    });
    fakeSetup({}, true);
    const section = await open();
    const movies = within(
      await within(section).findByRole("region", { name: "Movies" }),
    );
    expect(movies.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["/data/media/moviesDefault", "/data/media/more"],
    );
    expect(
      within(section).getByRole("region", { name: "Series" }),
    ).toHaveTextContent("/data/media/tv");
    expect(
      within(section).queryByLabelText("Movies folder 1"),
    ).not.toBeInTheDocument();

    await edit(section);
    expect(within(section).getByLabelText("Movies folder 2")).toHaveValue(
      "/data/media/more",
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Cancel" }),
    );
    expect(
      within(section).queryByLabelText("Movies folder 1"),
    ).not.toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Edit Root Folders" }),
    ).toBeInTheDocument();
  });

  it("appear in Settings, prefilled and editable, and save as given", async () => {
    const saved: unknown[] = [];
    fakeSettings((b) => saved.push(b));
    fakeSetup({}, true);
    const section = await edit(await open());
    const nav = await screen.findByRole("navigation", {
      name: "Settings sections",
    });
    expect(within(nav).getByRole("link", { name: "Library" })).toHaveAttribute(
      "href",
      "/settings#settings-library",
    );

    const movies = await within(section).findByLabelText("Movies folder 1");
    expect(movies).toHaveValue("/data/media/movies");
    await userEvent.clear(movies);
    await userEvent.type(movies, "/data/films");
    await userEvent.click(
      within(section).getByRole("button", { name: "Add Movies folder" }),
    );
    await userEvent.type(
      within(section).getByLabelText("Movies folder 2"),
      "/data/more",
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save Root Folders" }),
    );

    expect(
      await within(section).findByRole("button", { name: "Edit Root Folders" }),
    ).toBeInTheDocument(); // back to the list
    expect(saved).toEqual([
      { movies: ["/data/films", "/data/more"], series: ["/data/media/tv"] },
    ]);
  });

  it("marks the first folder as the default for adding a Title and lets another take over", async () => {
    const saved: unknown[] = [];
    fakeSettings((b) => saved.push(b));
    fakeSetup({}, true);
    const section = await edit(await open());
    await userEvent.click(
      await within(section).findByRole("button", { name: "Add Series folder" }),
    );
    await userEvent.type(
      within(section).getByLabelText("Series folder 2"),
      "/data/anime",
    );
    expect(within(section).getAllByText("Default")).toHaveLength(2); // first of each kind

    await userEvent.click(
      within(section).getByRole("button", {
        name: "Make Series folder 2 the default",
      }),
    );
    expect(within(section).getByLabelText("Series folder 1")).toHaveValue(
      "/data/anime",
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save Root Folders" }),
    );
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({
      movies: ["/data/media/movies"],
      series: ["/data/anime", "/data/media/tv"],
    });
  });

  it("shows what is wrong with a folder next to it", async () => {
    fakeSettings();
    fakeSetup({}, true);
    const section = await edit(await open());
    const movies = await within(section).findByLabelText("Movies folder 1");
    await userEvent.clear(movies);
    await userEvent.type(movies, "/missing");
    await userEvent.click(
      within(section).getByRole("button", { name: "Save Root Folders" }),
    );
    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "This folder does not exist",
    );
    expect(movies).toHaveAttribute("aria-invalid", "true");
  });

  it("removes a folder but keeps at least one per kind", async () => {
    fakeSettings();
    fakeSetup({}, true);
    const section = await edit(await open());
    expect(
      await within(section).findByRole("button", {
        name: "Remove Movies folder 1",
      }),
    ).toBeDisabled();
    await userEvent.click(
      within(section).getByRole("button", { name: "Add Movies folder" }),
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Remove Movies folder 2" }),
    );
    expect(
      within(section).queryByLabelText("Movies folder 2"),
    ).not.toBeInTheDocument();
  });
});

describe("what each step asks of you", () => {
  const doneAll = {
    language: "done",
    download_client: "done",
    indexer: "done",
    root_folders: "done",
    version_defaults: "done",
  } as const;
  const stepOf = (name: string) => screen.findByRole("region", { name });

  it("says on every step whether it is required or can be skipped", async () => {
    fakeSettings();
    fakeSetup();
    fakeAdoption();
    renderApp();
    await screen.findByRole("region", { name: "Root folders" });
    const need = async (name: string) =>
      (
        await within(await stepOf(name)).findAllByText(/^(Required|Optional)$/)
      ).map((n) => n.textContent);
    for (const name of [
      "Account",
      "Primary Language",
      "Download client",
      "Indexer",
      "Root folders",
      "Version defaults",
      "Summary",
    ])
      expect(await need(name)).toEqual(["Required"]);
    for (const name of ["Profiles", "Adopt existing library"])
      expect(await need(name)).toEqual(["Optional"]);
  });

  it("explains the Cutoff and the size limits in the Profiles step", async () => {
    fakeSettings();
    fakeSetup();
    fakeAdoption();
    renderApp();
    const profiles = await stepOf("Profiles");
    expect(
      await within(profiles).findByText(/Good enough at/),
    ).toHaveTextContent(/Cutoff/);
    expect(profiles).toHaveTextContent(/size limits/);
    expect(profiles).toHaveTextContent(/Profiles/);
  });

  it("keeps the Version defaults step open while they are being chosen", async () => {
    fakeSettings();
    const setup = fakeSetup({ ...doneAll, version_defaults: "todo" });
    fakeAdoption();
    server.use(
      on(listProfiles, ({ response }) =>
        response(200).json(
          profileList([
            profile("hd-primary", "HD"),
            profile("uhd-primary", "4K", { resolution: "uhd" }),
          ]),
        ),
      ),
      // As the server: done as soon as Movies and Series each have one default.
      ...versionDefaultsHandlers(
        {
          movie: { hd: null, uhd: null },
          series: { hd: "hd-primary", uhd: null },
          from_config_file: false,
        },
        () => {
          setup.sections.version_defaults = "done";
        },
      ),
    );
    renderApp();
    const step = await stepOf("Version defaults");
    await userEvent.selectOptions(
      await within(step).findByLabelText("HD default for Movies"),
      "hd-primary",
    );
    expect(
      await findToast("Saved the HD default for Movies"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(screen.getByRole("region", { name: "Summary" })).queryByText(
          /still to do/,
        ),
      ).not.toBeInTheDocument(),
    );
    await userEvent.selectOptions(
      within(step).getByLabelText("UHD default for Movies"),
      "uhd-primary",
    );
    expect(within(step).getByLabelText("UHD default for Movies")).toHaveValue(
      "uhd-primary",
    );
  });

  it("ends with a Summary that links to the Overview and Health and says media servers are connected in Settings", async () => {
    fakeSettings();
    fakeSetup(doneAll);
    fakeAdoption();
    renderApp();
    const summary = await stepOf("Summary");
    expect(
      within(summary).getByRole("link", { name: "Overview" }),
    ).toHaveAttribute("href", "/");
    expect(
      within(summary).getByRole("link", { name: "Health" }),
    ).toHaveAttribute("href", "/health");
    expect(
      within(summary).getByRole("link", { name: "Profiles" }),
    ).toHaveAttribute("href", "/settings/profiles");
    expect(summary).toHaveTextContent(/Connect your media servers in Settings/);
    expect(
      within(summary).getByRole("link", { name: "Media servers" }),
    ).toHaveAttribute("href", "/settings/media-servers");
    expect(summary).not.toHaveTextContent(/still to do/);
  });

  it("names what is still to do in the Summary, and a link finishes setup before it opens its place", async () => {
    fakeSettings();
    const setup = fakeSetup({ ...doneAll, indexer: "todo" });
    fakeAdoption();
    renderApp();
    const summary = await stepOf("Summary");
    expect(summary).toHaveTextContent("Indexer: still to do");

    await userEvent.click(
      within(summary).getByRole("link", { name: "Health" }),
    );
    expect(await within(summary).findByRole("alert")).toHaveTextContent(
      "Indexer",
    );
    expect(location.pathname).toBe("/"); // refused: the address went back

    setup.sections.indexer = "done";
    await userEvent.click(
      within(summary).getByRole("link", { name: "Health" }),
    );
    expect(
      await screen.findByRole("button", { name: "Overview" }),
    ).toBeInTheDocument(); // the shell
    expect(location.pathname).toBe("/health");
    history.replaceState(null, "", "/");
  });

  it("can be worked through with the keyboard from the first control to Finish Setup", async () => {
    fakeSettings();
    const setup = fakeSetup(doneAll);
    fakeAdoption();
    const user = userEvent.setup();
    renderApp();
    await stepOf("Summary");
    const reached: string[] = [];
    for (let i = 0; i < 80 && !reached.includes("Finish Setup"); i++) {
      await user.tab();
      const el = document.activeElement as HTMLElement;
      reached.push(el.getAttribute("aria-label") ?? el.textContent ?? "");
    }
    // Every folded step's Edit button, the Summary's links and Finish Setup, in page order.
    expect(reached.filter((n) => n === "Edit")).toHaveLength(5);
    expect(reached.indexOf("Overview")).toBeLessThan(reached.indexOf("Health"));
    expect(reached.indexOf("Health")).toBeLessThan(
      reached.indexOf("Media servers"),
    );
    expect(reached.at(-1)).toBe("Finish Setup");

    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("button", { name: "Overview" }),
    ).toBeInTheDocument();
    expect(setup.finishCalls).toBe(1);
  });
});

describe("the wizard on a phone", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("max-width: 639"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows every step in one column down to the Summary, with the step tags beside the titles", async () => {
    fakeSettings();
    fakeSetup();
    fakeAdoption();
    renderApp();
    const summary = await screen.findByRole("region", { name: "Summary" });
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent?.replace(/^\d+/, ""));
    expect(headings).toEqual([
      "Account",
      "Primary Language",
      "Download client",
      "Indexer",
      "Root folders",
      "Version defaults",
      "Profiles",
      "Adopt existing library",
      "Summary",
    ]);
    expect(
      within(summary).getByRole("button", { name: "Finish Setup" }),
    ).toBeInTheDocument();
  });
});
