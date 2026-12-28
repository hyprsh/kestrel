import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  listProfileDetails,
  listProfileSuggestions,
  patchProfile,
  patchVersionDefaults,
} from "@contract/profiles.ts";
import type { Reply } from "@contract/route.ts";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { findToast } from "../test/toasts";
import { fakeSetup } from "../test/fakeSetup";
import {
  profile,
  profileList,
  versionDefaultsHandlers,
  type Profile,
  type VersionDefaults,
} from "../test/profiles";
import { actionBar, queryActionBar } from "../test/actionBar";
import { createAccount as accountRoute, getMe } from "@contract/auth.ts";
import { on } from "../test/v2";
import { languageRegion } from "@contract/settings.ts";
import { settingsDefaults, settingsHandlers } from "../test/settings";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const me = {
  username: "admin",
  role: "admin",
  method: "session",
  proxy_user: null,
  from_config_file: false,
} as const;
const problem = (status: number, code: string, detail: string) => ({
  type: "about:blank",
  title: "x",
  status,
  code,
  detail,
});

type Sent = { path: string; body: unknown };
type Details = Reply<typeof listProfileDetails>["items"][number];
type SuggestionGroup = Reply<typeof listProfileSuggestions>["groups"][number];
type Suggestion = SuggestionGroup["items"][number];

const seeded = (): Profile[] => [
  profile("hd-primary", "HD"),
  profile("hd-original", "HD Original", { language_rule: "original" }),
  profile("any-primary", "Any", { any: true }),
  profile("any-original", "Any Original", {
    any: true,
    language_rule: "original",
  }),
  profile("4k-primary", "4K", { resolution: "uhd" }),
  profile("4k-original", "4K Original", {
    resolution: "uhd",
    language_rule: "original",
  }),
];

const bothDefaults = (): VersionDefaults => ({
  movie: { hd: "hd-primary", uhd: "4k-primary" },
  series: { hd: "hd-primary", uhd: "4k-primary" },
  from_config_file: false,
});

const serveProfiles = (items: Profile[], declared = false) =>
  server.use(
    on(listProfiles, ({ response }) =>
      response(200).json(profileList(items, declared)),
    ),
  );

/** The Profile and settings API with real behaviour for the rules the UI leans on. */
function fakeProfiles(
  opts: {
    fresh?: boolean;
    groups?: SuggestionGroup[];
    primary?: "en" | "de" | "fr";
  } = {},
) {
  const sent: Sent[] = [];
  let signedIn = !opts.fresh;
  let profiles = seeded();
  let groups = opts.groups ?? [];
  const documents = settingsDefaults();
  documents["language-region"].primary_language = opts.primary ?? "en";
  if (opts.fresh) fakeSetup();
  server.use(
    on(getMe, ({ response }) =>
      signedIn
        ? response(200).json(me)
        : response("default").json(
            { ...problem(401, "setup_required", "x") },
            { status: 401 },
          ),
    ),
    on(accountRoute, ({ response }) => {
      signedIn = true;
      return response(201).json(me);
    }),
    ...settingsHandlers(documents, (path, body) => sent.push({ path, body })),
    ...versionDefaultsHandlers(bothDefaults(), (body) =>
      sent.push({ path: "version-defaults", body }),
    ),
    on(listProfiles, ({ response }) =>
      response(200).json(profileList(profiles)),
    ),
    on(listProfileSuggestions, ({ response }) =>
      response(200).json({ groups }),
    ),
    on(createProfile, async ({ request, response }) => {
      const body = await request.json();
      sent.push({ path: "import", body });
      const hit = groups
        .flatMap((g) => g.items)
        .find(
          (i) =>
            i.release_family === body.release_family &&
            i.resolution === body.resolution &&
            i.language_rule === body.language_rule,
        )!;
      const made = profile(`made-${profiles.length}`, hit.name, {
        language_rule: hit.language_rule,
        release_family: hit.release_family,
        resolution: hit.resolution,
        kinds: hit.kinds,
        custom: true,
      });
      profiles = [...profiles, made];
      groups = groups
        .map((g) => ({ ...g, items: g.items.filter((i) => i !== hit) }))
        .filter((g) => g.items.length > 0);
      return response(201).json(made);
    }),
    on(patchProfile, async ({ request, params, response }) => {
      const body = await request.json();
      sent.push({ path: `profile ${params.key}`, body });
      const cur = profiles.find((p) => p.key === params.key)!;
      profiles = profiles.map((p) =>
        p.key === cur.key ? ({ ...p, ...body } as Profile) : p,
      );
      return response(200).json(profiles.find((p) => p.key === cur.key)!);
    }),
  );
  return sent;
}

const createAccount = async () => {
  await userEvent.type(
    await screen.findByLabelText("Password"),
    "correct horse",
  );
  await userEvent.type(
    screen.getByLabelText("Confirm password"),
    "correct horse",
  );
  await userEvent.click(screen.getByRole("button", { name: "Create Account" }));
};

describe("the wizard Primary Language section", () => {
  it("explains the choice, prefills the country from the language and saves both", async () => {
    const sent = fakeProfiles({ fresh: true });
    renderApp();
    await createAccount();

    const section = await screen.findByRole("region", {
      name: "Primary Language",
    });
    expect(
      await within(section).findByText(/required audio/i),
    ).toBeInTheDocument(); // the explainer
    const language = within(section).getByLabelText("Primary Language");
    expect(language).toHaveValue("en");
    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "US",
    );

    await userEvent.selectOptions(language, "de");
    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "DE",
    );
    await userEvent.selectOptions(language, "fr");
    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "FR",
    );

    // The country stays editable.
    await userEvent.clear(
      within(section).getByLabelText("Release-date country"),
    );
    await userEvent.type(
      within(section).getByLabelText("Release-date country"),
      "be",
    );
    await userEvent.click(
      within(section).getByRole("button", { name: "Save Language" }),
    );

    expect(await findToast("Language saved")).toBeInTheDocument();
    expect(within(section).queryByText("Saved.")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "language-region",
        body: { primary_language: "fr", release_date_country: "BE" },
      }),
    );
  });
});

describe("the Version defaults in Settings", () => {
  const openDefaults = async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(
      await screen.findByRole("link", { name: "Profiles" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Change…" }),
    );
  };

  it("sets a default per resolution for Movies and for Series, offering the Profiles of that resolution", async () => {
    const sent = fakeProfiles();
    await openDefaults();

    const hdMovies = await screen.findByLabelText("HD default for Movies");
    expect(hdMovies).toHaveValue("hd-primary");
    expect(screen.getByLabelText("UHD default for Movies")).toHaveValue(
      "4k-primary",
    );
    const uhdSeries = within(screen.getByLabelText("UHD default for Series"));
    expect(uhdSeries.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "None",
      "4K",
      "4K Original",
    ]);

    await userEvent.selectOptions(
      screen.getByLabelText("HD default for Series"),
      "hd-original",
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "version-defaults",
        body: { series: { hd: "hd-original" } },
      }),
    );
    expect(
      await findToast("Saved the HD default for Series"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("HD default for Series")).toHaveValue(
      "hd-original",
    );

    // "None" turns that Version off for new Titles.
    await userEvent.selectOptions(
      screen.getByLabelText("UHD default for Movies"),
      "",
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "version-defaults",
        body: { movie: { uhd: null } },
      }),
    );
  });

  it("shows why a default cannot be saved", async () => {
    fakeProfiles();
    await openDefaults();
    // The server refuses a default that is a disabled Profile; the message reaches the admin.
    server.use(
      on(patchVersionDefaults, ({ response }) =>
        response("default").json(
          problem(422, "validation", "HD is turned off"),
          { status: 422 },
        ),
      ),
    );
    await userEvent.selectOptions(
      await screen.findByLabelText("HD default for Movies"),
      "hd-original",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "HD is turned off",
    );
  });
});

describe("Settings", () => {
  // Settings shows one section at a time, the first until another is chosen in the panel.
  const open = async (section?: string) => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    if (section)
      await userEvent.click(await screen.findByRole("link", { name: section }));
  };
  const bar = () => actionBar();

  type Quality = { name: string; accepted: boolean };
  const ladderOf = (names: string[], off: string[] = []): Quality[] =>
    names.map((name) => ({ name, accepted: !off.includes(name) }));
  const emptyOverlay = (): Details["overlay"] => ({
    min_score: null,
    upgrade_until: null,
    series: { cutoff: null, qualities: null },
    movies: { cutoff: null, qualities: null },
    episode_size: { min: null, max: null },
    movie_size: { min: null, max: null },
  });
  const scoring = (
    names: string[],
    min: number,
    over: { off?: string[]; cutoff?: string | null; ladder?: Quality[] } = {},
  ) => {
    const trash = ladderOf(names);
    const ladder = over.ladder ?? ladderOf(names, over.off);
    return {
      qualities: ladder.filter((q) => q.accepted).map((q) => q.name),
      ladder,
      trash_ladder: trash,
      cutoff: over.cutoff ?? null,
      min_score: min,
      trash_min_score: min,
      custom_formats: [
        { name: "WEB Tier 01", score: 1700 },
        { name: "HDR", score: 500 },
        { name: "x265 (HD)", score: -150 },
        { name: "Repack", score: 5 },
      ],
    };
  };
  const GB = 1024 ** 3;
  const best = [
    "Remux-1080p",
    "Bluray-1080p",
    "WEBDL-1080p",
    "WEBRip-1080p",
    "HDTV-1080p",
  ];
  /** The HD Profile as the user set it up: WEB-DL 1080p is good enough, up to Score 2,000, 1 - 10 GB per episode, HDTV off. */
  const configuredHd = (): Details => ({
    key: "hd-primary",
    titles: 6,
    below_cutoff: 12,
    overlay: {
      ...emptyOverlay(),
      upgrade_until: 2000,
      series: {
        cutoff: "WEBDL-1080p",
        qualities: ladderOf(best, ["HDTV-1080p"]),
      },
      episode_size: { min: GB, max: 10 * GB },
    },
    movies: scoring(
      ["Remux-1080p", "Bluray-1080p", "WEBDL-1080p", "HDTV-720p"],
      0,
    ),
    series: scoring(best, 0, { off: ["HDTV-1080p"], cutoff: "WEBDL-1080p" }),
  });
  const serveDetails = (over: Partial<Record<string, Details>> = {}) =>
    server.use(
      on(listProfileDetails, ({ response }) =>
        response(200).json({
          items: [
            ...seeded(),
            ...Object.keys(over)
              .filter((k) => !seeded().some((p) => p.key === k))
              .map((k) => ({ key: k })),
          ].map(
            (p): Details =>
              over[p.key] ?? {
                key: p.key,
                titles: p.key === "hd-primary" ? 6 : 0,
                below_cutoff: 0,
                overlay: emptyOverlay(),
                movies: scoring(
                  ["Remux-1080p", "Bluray-1080p", "WEBDL-1080p", "HDTV-720p"],
                  0,
                ),
                series: scoring(
                  ["Remux-1080p", "Bluray-1080p", "WEBDL-1080p", "HDTV-720p"],
                  0,
                ),
              },
          ),
        }),
      ),
    );

  it("lists the General and Profiles pages in the jump list", async () => {
    fakeProfiles();
    await open();
    const nav = await screen.findByRole("navigation", {
      name: "Settings sections",
    });
    expect(within(nav).getByRole("link", { name: "General" })).toHaveAttribute(
      "href",
      "/settings#settings-general",
    );
    expect(within(nav).getByRole("link", { name: "Profiles" })).toHaveAttribute(
      "href",
      "/settings#settings-profiles",
    );
    expect(
      await within(
        await screen.findByRole("region", { name: "Language" }),
      ).findByLabelText("Primary language"),
    ).toHaveValue("en");
  });

  it("keeps a Language change as a draft and saves it from the bar", async () => {
    const sent = fakeProfiles();
    await open();
    const section = await screen.findByRole("region", { name: "Language" });
    await userEvent.selectOptions(
      await within(section).findByLabelText("Primary language"),
      "de",
    );

    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "DE",
    );
    expect(bar()).toHaveTextContent(
      "2 unsaved changes · Primary language, Country",
    );
    expect(sent).toEqual([]); // nothing is sent until Save
    await userEvent.click(within(bar()).getByRole("button", { name: "Save" }));

    expect(await findToast("Language saved")).toBeInTheDocument();
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "language-region",
        body: { primary_language: "de", release_date_country: "DE" },
      }),
    );
    expect(within(section).getByLabelText("Primary language")).toHaveValue(
      "de",
    );
    expect(queryActionBar()).not.toBeInTheDocument();
  });

  it("marks a changed row, and Discard puts every row back", async () => {
    fakeProfiles();
    await open();
    const section = await screen.findByRole("region", { name: "Language" });
    await userEvent.selectOptions(
      await within(section).findByLabelText("Primary language"),
      "fr",
    );
    await userEvent.clear(
      within(section).getByLabelText("Release-date country"),
    );
    await userEvent.type(
      within(section).getByLabelText("Release-date country"),
      "be",
    );
    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "BE",
    );

    await userEvent.click(
      within(bar()).getByRole("button", { name: "Discard" }),
    );
    expect(queryActionBar()).not.toBeInTheDocument();
    expect(within(section).getByLabelText("Primary language")).toHaveValue(
      "en",
    );
    expect(within(section).getByLabelText("Release-date country")).toHaveValue(
      "US",
    );
  });

  it("asks before leaving the page with unsaved changes, and leaves once told to discard", async () => {
    fakeProfiles();
    await open();
    const section = await screen.findByRole("region", { name: "Language" });
    await userEvent.selectOptions(
      await within(section).findByLabelText("Primary language"),
      "fr",
    );

    await userEvent.click(screen.getByRole("link", { name: "Profiles" }));
    const ask = await screen.findByRole("dialog", {
      name: "Leave without saving?",
    });
    expect(ask).toHaveTextContent("Primary language, Country");
    expect(
      screen.queryByRole("heading", { name: "Profiles", level: 2 }),
    ).not.toBeInTheDocument();

    await userEvent.click(
      within(ask).getByRole("button", { name: "Keep Editing" }),
    );
    expect(
      screen.queryByRole("dialog", { name: "Leave without saving?" }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Primary language")).toHaveValue("fr");

    await userEvent.click(screen.getByRole("link", { name: "Profiles" }));
    await userEvent.click(
      within(
        await screen.findByRole("dialog", { name: "Leave without saving?" }),
      ).getByRole("button", { name: "Discard and Leave" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Profiles", level: 2 }),
    ).toBeInTheDocument();
    expect(queryActionBar()).not.toBeInTheDocument();
  });

  it("leaves without asking when nothing changed", async () => {
    fakeProfiles();
    await open("Profiles");
    expect(
      await screen.findByRole("heading", { name: "Profiles", level: 2 }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Leave without saving?" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the draft and says why when the save fails", async () => {
    fakeProfiles();
    server.use(
      on(languageRegion.patch, ({ response }) =>
        response("default").json(problem(500, "internal", "database locked"), {
          status: 500,
        }),
      ),
    );
    await open();
    const section = await screen.findByRole("region", { name: "Language" });
    await userEvent.selectOptions(
      await within(section).findByLabelText("Primary language"),
      "de",
    );
    await userEvent.click(within(bar()).getByRole("button", { name: "Save" }));

    expect(
      await within(section).findByText("Could not save. Try again."),
    ).toBeInTheDocument();
    expect(
      await findToast("Could not save Primary language, Country"),
    ).toBeInTheDocument();
    expect(bar()).toBeInTheDocument();
  });

  it("shows each Profile as a card with its ladder best first, what uses it and what it does", async () => {
    fakeProfiles();
    serveDetails({ "hd-primary": configuredHd() });
    await open("Profiles");
    const hd = await screen.findByRole("region", { name: "HD" });
    expect(await within(hd).findByText("6 Titles")).toBeInTheDocument();
    // Remux first, the cutoff dark, the quality turned off struck through.
    expect(
      within(hd)
        .getByText("Remux 1080p")
        .compareDocumentPosition(within(hd).getByText("WEBRip 1080p")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(hd).getByText("WEB-DL 1080p")).toHaveAttribute(
      "title",
      "Good enough here",
    );
    expect(within(hd).getByText("WEB-DL 1080p")).toHaveAttribute(
      "data-tone",
      "cutoff",
    );
    expect(within(hd).getByText("HDTV 1080p")).toHaveAttribute(
      "title",
      "Not accepted",
    );
    expect(within(hd).getByText("HDTV 1080p")).toHaveAttribute(
      "data-tone",
      "no",
    );
    expect(within(hd).getByText("1 – 10 GB per episode")).toBeInTheDocument();
    expect(within(hd).getByText("Primary Language audio")).toBeInTheDocument();
    expect(
      within(hd).getByText("Upgrade until Score 2,000"),
    ).toBeInTheDocument();
    expect(
      within(hd).getByText("12 files below the cutoff"),
    ).toBeInTheDocument();
    expect(
      within(hd).getByText("Default for Movies and Series in HD"),
    ).toBeInTheDocument();
    expect(
      within(
        await screen.findByRole("region", { name: "New Titles get" }),
      ).getByText("HD", { selector: "b" }),
    ).toBeInTheDocument();

    // A Profile nobody set up says Upgrades never stop; one with a cutoff but no Score stops at the cutoff.
    const any = screen.getByRole("region", { name: "Any" });
    expect(
      await within(any).findByText("Upgrades never stop"),
    ).toBeInTheDocument();
    expect(within(any).queryByText(/per episode/)).not.toBeInTheDocument();
    expect(within(any).queryByText(/below the cutoff/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Change…" }));
    expect(
      await screen.findByLabelText("UHD default for Movies"),
    ).toBeInTheDocument();
  });

  it("says when Movies and Series get different defaults, or none", async () => {
    fakeProfiles();
    server.use(
      ...versionDefaultsHandlers({
        movie: { hd: "any-primary", uhd: null },
        series: { hd: null, uhd: null },
        from_config_file: false,
      }),
    );
    serveDetails();
    await open("Profiles");
    const line = await screen.findByRole("region", { name: "New Titles get" });
    expect(
      await within(line).findByText("Movies Any, Series none"),
    ).toBeInTheDocument();
    expect(within(line).getByText("None")).toBeInTheDocument();
  });

  it("locks only the defaults when the Config File sets only those", async () => {
    fakeProfiles();
    server.use(
      ...versionDefaultsHandlers({ ...bothDefaults(), from_config_file: true }),
    );
    serveDetails();
    await open("Profiles");
    expect(
      await screen.findByRole("button", { name: "New Profile…" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Change…" })).toBeDisabled();
    expect(
      screen.getByText(/The Config File sets the Version defaults/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/The Config File sets the Profiles/),
    ).not.toBeInTheDocument();
  });

  it("does not lock the defaults when only the Profiles are declared", async () => {
    fakeProfiles();
    serveProfiles(seeded(), true);
    serveDetails();
    await open("Profiles");
    expect(
      await screen.findByRole("button", { name: "New Profile…" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Change…" })).toBeEnabled();
    expect(
      screen.getByText(/The Config File sets the Profiles/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/The Config File sets the Version defaults/),
    ).not.toBeInTheDocument();
  });

  const remux4k: Suggestion = {
    name: "4K Remux",
    release_family: "remux-web",
    resolution: "uhd",
    any: false,
    language_rule: "primary",
    kinds: ["movie", "series"],
  };
  const suggested: SuggestionGroup[] = [
    {
      release_family: "remux-web",
      name: "Remux + WEB",
      items: [
        remux4k,
        {
          name: "4K Remux German",
          release_family: "remux-web",
          resolution: "uhd",
          any: false,
          language_rule: "de",
          kinds: ["movie"],
        },
      ],
    },
    {
      release_family: "sqp",
      name: "SQP",
      items: [
        {
          name: "SQP 1080p",
          release_family: "sqp",
          resolution: "hd",
          any: false,
          language_rule: "primary",
          kinds: ["movie"],
        },
      ],
    },
  ];

  // The Suggested section is a Collapse: its rows are reachable once it is open.
  const openSuggested = async () => {
    const toggle = await screen.findByRole("button", { name: "Suggested" });
    if (toggle.getAttribute("aria-expanded") === "false")
      await userEvent.click(toggle);
    return screen.findByRole("region", { name: "Suggested" });
  };

  it("lists Suggested Profiles by Release Family with their kinds and a chip naming the language", async () => {
    fakeProfiles({ groups: suggested });
    serveDetails();
    await open("Profiles");
    const section = await openSuggested();
    const remux = within(
      within(section).getAllByRole("group", { name: "Remux + WEB" })[0],
    );
    expect(remux.getByText("4K Remux")).toBeInTheDocument();
    expect(remux.getByText("Movies and Series")).toBeInTheDocument();
    expect(remux.getByTitle("Primary Language: English")).toHaveTextContent(
      "English",
    );
    expect(within(section).getAllByRole("group", { name: "SQP" })).toHaveLength(
      1,
    );
  });

  it("puts the named-language recipes under Other languages, closed until opened", async () => {
    fakeProfiles({ groups: suggested });
    serveDetails();
    await open("Profiles");
    const section = within(await openSuggested());
    const toggle = section.getByRole("button", { name: "Other languages" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // The Primary and Original recipes are outside it, the named one inside.
    expect(section.getAllByText("4K Remux")).toHaveLength(1);
    expect(section.getByText("4K Remux German")).not.toBeVisible();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(section.getByText("4K Remux German")).toBeVisible();
    expect(section.getAllByText("Movies")[0]).toBeInTheDocument();
    expect(section.getByTitle("German audio")).toHaveTextContent("German");
  });

  it("names the Primary Language a Primary recipe resolves to", async () => {
    fakeProfiles({ groups: suggested, primary: "de" });
    serveDetails();
    await open("Profiles");
    expect(
      (await screen.findAllByTitle("Primary Language: German"))[0],
    ).toHaveTextContent("German");
  });

  it("says Original on an Original Language recipe, with a hint that it follows each Title", async () => {
    fakeProfiles({
      groups: [
        {
          release_family: "sqp",
          name: "SQP",
          items: [
            {
              name: "SQP Original",
              release_family: "sqp",
              resolution: "hd",
              any: false,
              language_rule: "original",
              kinds: ["movie"],
            },
          ],
        },
      ],
    });
    serveDetails();
    await open("Profiles");
    expect(
      await screen.findByTitle("Follows each Title’s Original Language"),
    ).toHaveTextContent("Original");
  });

  it("folds the whole Suggested section: closed once the household has Profiles, opening on a click", async () => {
    fakeProfiles({ groups: suggested });
    serveDetails();
    await open("Profiles");
    const toggle = await screen.findByRole("button", { name: "Suggested" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("starts the Suggested section open while the household has no Profiles", async () => {
    fakeProfiles({ groups: suggested });
    serveProfiles([]);
    serveDetails();
    await open("Profiles");
    expect(
      await screen.findByRole("button", { name: "Suggested" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("moves an added Suggested Profile into the Profiles list, enabled, without a reload", async () => {
    const sent = fakeProfiles({ groups: suggested });
    serveDetails();
    await open("Profiles");
    await openSuggested();
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 4K Remux" }),
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "import",
        body: {
          release_family: "remux-web",
          resolution: "uhd",
          any: false,
          language_rule: "primary",
        },
      }),
    );
    expect(
      await screen.findByRole("button", { name: "Edit 4K Remux" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add 4K Remux" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Other languages" }),
    );
    expect(
      screen.getByRole("button", { name: "Add 4K Remux German" }),
    ).toBeInTheDocument(); // still listed, under Other languages
  });

  it("hides Suggested when there are no suggestions", async () => {
    fakeProfiles();
    serveDetails();
    await open("Profiles");
    await screen.findByRole("button", { name: "Edit HD" });
    expect(
      screen.queryByRole("region", { name: "Suggested" }),
    ).not.toBeInTheDocument();
  });

  it("makes Suggested read-only when the Config File declares the Profiles", async () => {
    fakeProfiles({ groups: suggested });
    serveProfiles(seeded(), true);
    serveDetails();
    await open("Profiles");
    await openSuggested();
    expect(
      await screen.findByRole("button", { name: "Add 4K Remux" }),
    ).toBeDisabled();
    expect(
      screen.getAllByText(/The Config File sets the Profiles/),
    ).toHaveLength(1);
  });

  it("shows each Profile’s Release Family, language and kinds", async () => {
    fakeProfiles();
    serveProfiles([
      profile("r", "4K Remux German", {
        language_rule: "de",
        release_family: "remux-web",
        kinds: ["movie"],
      }),
      ...seeded().slice(0, 1),
    ]);
    serveDetails();
    await open("Profiles");
    const card = await screen.findByRole("region", { name: "4K Remux German" });
    expect(within(card).getByText("Remux + WEB")).toBeInTheDocument();
    expect(within(card).getByText("German audio")).toBeInTheDocument();
    expect(within(card).getByText("Movies")).toBeInTheDocument();
    const hd = screen.getByRole("region", { name: "HD" });
    expect(within(hd).getByText("Bluray + WEB")).toBeInTheDocument();
    expect(within(hd).getByText("Movies and Series")).toBeInTheDocument();
  });

  it("says No Upgrades past the cutoff for a cutoff with no Upgrade-until Score", async () => {
    fakeProfiles();
    const hd = configuredHd();
    serveDetails({
      "hd-primary": { ...hd, overlay: { ...hd.overlay, upgrade_until: null } },
    });
    await open("Profiles");
    expect(
      await within(
        await screen.findByRole("region", { name: "HD" }),
      ).findByText("No Upgrades past the cutoff"),
    ).toBeInTheDocument();
  });

  it("edits a Profile in a side sheet: what it does with Original-only Releases, saved with the sheet’s own Save", async () => {
    const sent = fakeProfiles();
    serveDetails();
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });

    expect(
      await within(sheet).findByText("Saving rescores the files under it"),
    ).toBeInTheDocument();
    expect(
      within(sheet)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(
      ["Remux 1080p", "BluRay 1080p", "WEB-DL 1080p", "HDTV 720p"].map(
        (q) => q,
      ),
    );
    expect(within(sheet).getByRole("button", { name: "Save" })).toBeDisabled();
    const choice = within(sheet).getByLabelText("Audio");
    expect(
      within(choice)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Primary Language audio",
      "Primary Language audio, or the original (offered for approval)",
      "Primary Language audio, or the original language",
    ]);
    await userEvent.selectOptions(choice, "offer");
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "profile hd-primary",
        body: { original_language: "offer" },
      }),
    );
    expect(await findToast("Saved HD")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "HD" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("opens a Profile’s checklist as the user set it, and sends the whole overlay when a field changes", async () => {
    const sent = fakeProfiles();
    serveDetails({ "hd-primary": configuredHd() });
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });

    const items = () => within(sheet).getAllByRole("listitem");
    expect(items().map((li) => li.textContent)).toEqual([
      "Remux 1080p",
      "BluRay 1080p",
      "WEB-DL 1080pcutoff",
      "WEBRip 1080p",
      "HDTV 1080pnot accepted",
    ]);
    expect(
      within(sheet).getByRole("checkbox", { name: "Accept HDTV 1080p" }),
    ).not.toBeChecked();
    expect(
      within(sheet).getByRole("checkbox", { name: "Accept WEB-DL 1080p" }),
    ).toBeChecked();
    expect(within(sheet).getByLabelText("Good enough at")).toHaveValue(
      "WEBDL-1080p",
    );
    expect(within(sheet).getByLabelText("Upgrade until Score")).toHaveValue(
      "2000",
    );
    expect(within(sheet).getByLabelText("Minimum Score")).toHaveValue("0");
    expect(
      within(sheet).getByLabelText("Size per episode, smallest in GB"),
    ).toHaveValue("1");
    expect(
      within(sheet).getByLabelText("Size per episode, largest in GB"),
    ).toHaveValue("10");
    expect(
      within(sheet).getByText(/12 files below the cutoff in this Profile/),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByText("Saving rescores the files under it"),
    ).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Save" })).toBeDisabled();

    await userEvent.clear(within(sheet).getByLabelText("Upgrade until Score"));
    await userEvent.type(
      within(sheet).getByLabelText("Upgrade until Score"),
      "2500",
    );
    await userEvent.clear(
      within(sheet).getByLabelText("Size per episode, largest in GB"),
    );
    await userEvent.type(
      within(sheet).getByLabelText("Size per episode, largest in GB"),
      "20",
    );
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(sent.at(-1)?.path).toBe("profile hd-primary"));
    const overlay = (sent.at(-1)?.body as { overlay: Details["overlay"] })
      .overlay;
    expect(overlay.upgrade_until).toBe(2500);
    expect(overlay.episode_size).toEqual({ min: GB, max: 20 * GB });
    expect(overlay.series.cutoff).toBe("WEBDL-1080p");
    expect(
      overlay.series.qualities?.map((q) => `${q.name}:${q.accepted}`),
    ).toEqual([
      "Remux-1080p:true",
      "Bluray-1080p:true",
      "WEBDL-1080p:true",
      "WEBRip-1080p:true",
      "HDTV-1080p:false",
    ]);
    expect(overlay.movies).toEqual({ cutoff: null, qualities: null });
  });

  it("reorders the qualities with Alt and the arrow keys on a row’s handle and with its menu, and a tick turns a quality off", async () => {
    const sent = fakeProfiles();
    serveDetails({ "hd-primary": configuredHd() });
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });
    const order = () =>
      within(sheet)
        .getAllByRole("listitem")
        .map((li) => li.textContent?.replace(/cutoff|not accepted/, ""));

    const handle = within(sheet).getByRole("button", {
      name: "Move WEB-DL 1080p",
    });
    handle.focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(order()).toEqual([
      "Remux 1080p",
      "WEB-DL 1080p",
      "BluRay 1080p",
      "WEBRip 1080p",
      "HDTV 1080p",
    ]);
    await userEvent.keyboard("{Alt>}{ArrowDown}{ArrowDown}{/Alt}");
    expect(order()).toEqual([
      "Remux 1080p",
      "BluRay 1080p",
      "WEBRip 1080p",
      "WEB-DL 1080p",
      "HDTV 1080p",
    ]);
    // Moving past either end does nothing.
    within(sheet).getByRole("button", { name: "Move Remux 1080p" }).focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(order()[0]).toBe("Remux 1080p");

    // The handle's menu moves a row to the top.
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Move HDTV 1080p" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Move to Top" }),
    );
    expect(order()[0]).toBe("HDTV 1080p");

    // Turning the cutoff quality off takes the cutoff away (it must be accepted).
    await userEvent.click(
      within(sheet).getByRole("checkbox", { name: "Accept WEB-DL 1080p" }),
    );
    expect(within(sheet).getByLabelText("Good enough at")).toHaveValue("");
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe("profile hd-primary"));
    const overlay = (sent.at(-1)?.body as { overlay: Details["overlay"] })
      .overlay;
    expect(overlay.series.cutoff).toBeNull();
    expect(
      overlay.series.qualities?.map((q) => `${q.name}:${q.accepted}`),
    ).toEqual([
      "HDTV-1080p:false",
      "Remux-1080p:true",
      "Bluray-1080p:true",
      "WEBRip-1080p:true",
      "WEBDL-1080p:false",
    ]);
  });

  it("Reset to TRaSH puts the TRaSH order and ticks back and saves no quality list", async () => {
    const sent = fakeProfiles();
    serveDetails({ "hd-primary": configuredHd() });
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });
    await userEvent.click(
      within(sheet).getByRole("button", { name: "Reset to TRaSH" }),
    );
    expect(
      within(sheet).getByRole("checkbox", { name: "Accept HDTV 1080p" }),
    ).toBeChecked();
    expect(
      within(sheet).getByRole("button", { name: "Reset to TRaSH" }),
    ).toBeDisabled();
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe("profile hd-primary"));
    const overlay = (sent.at(-1)?.body as { overlay: Details["overlay"] })
      .overlay;
    expect(overlay.series.qualities).toBeNull();
    expect(overlay.series.cutoff).toBe("WEBDL-1080p");
  });

  it("says why a default Profile cannot be turned off", async () => {
    fakeProfiles();
    serveDetails();
    server.use(
      on(patchProfile, ({ response }) =>
        response("default").json(
          problem(
            409,
            "conflict",
            "New Titles default to that Profile: choose another default first",
          ),
          { status: 409 },
        ),
      ),
    );
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });
    await userEvent.click(
      await within(sheet).findByRole("switch", { name: "Enabled" }),
    );
    await userEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await within(sheet).findByRole("alert")).toHaveTextContent(
      "choose another default first",
    );
  });

  it("refuses a smallest size above the largest before sending anything", async () => {
    const sent = fakeProfiles();
    serveDetails();
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit HD" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "HD" });
    await userEvent.type(
      await within(sheet).findByLabelText("Size per Movie, smallest in GB"),
      "30",
    );
    await userEvent.type(
      within(sheet).getByLabelText("Size per Movie, largest in GB"),
      "5",
    );
    expect(within(sheet).getByRole("alert")).toHaveTextContent(
      "Size per Movie: the smallest size is above the largest.",
    );
    expect(within(sheet).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(sent).toEqual([]);
  });

  it("makes a New Profile as a copy and opens it, and deletes a custom Profile nobody uses", async () => {
    const sent = fakeProfiles();
    const custom = {
      ...seeded()[0],
      key: "custom-1",
      name: "Movies",
      custom: true,
    };
    server.use(
      on(createProfile, async ({ request, response }) => {
        sent.push({ path: "create", body: await request.json() });
        return response(201).json(custom);
      }),
      on(deleteProfile, ({ params, response }) => {
        sent.push({ path: `delete ${params.key}`, body: null });
        return response(204).empty();
      }),
    );
    serveDetails({
      "custom-1": {
        ...configuredHd(),
        key: "custom-1",
        titles: 0,
        below_cutoff: 0,
      },
    });
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "New Profile…" }),
    );
    const ask = await screen.findByRole("dialog", { name: "New Profile" });
    expect(within(ask).getByRole("button", { name: "Create" })).toBeDisabled();
    await userEvent.type(within(ask).getByLabelText("Name"), "Movies");
    await userEvent.selectOptions(
      within(ask).getByLabelText("Start from"),
      "hd-primary",
    );
    await userEvent.click(within(ask).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        path: "create",
        body: { name: "Movies", copy_from: "hd-primary" },
      }),
    );
  });
  const withCustom = (titles: number) => {
    const sent = fakeProfiles();
    const custom = {
      ...seeded()[0],
      key: "custom-1",
      name: "Movies",
      custom: true,
    };
    server.use(
      on(listProfiles, ({ response }) =>
        response(200).json(profileList([...seeded(), custom])),
      ),
      on(deleteProfile, ({ params, response }) => {
        sent.push({ path: `delete ${params.key}`, body: null });
        return response(204).empty();
      }),
    );
    serveDetails({
      "custom-1": {
        ...configuredHd(),
        key: "custom-1",
        below_cutoff: 0,
        titles,
      },
    });
    return sent;
  };

  it("cannot delete a custom Profile while Titles use it", async () => {
    withCustom(2);
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit Movies" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Movies" });
    expect(await within(sheet).findByLabelText("Name")).toHaveValue("Movies");
    expect(
      within(sheet).getByRole("button", { name: "Delete Profile" }),
    ).toBeDisabled();
    expect(within(sheet).getByText(/2 Titles use it/)).toBeInTheDocument();
  });

  it("deletes a custom Profile nobody uses after asking", async () => {
    const sent = withCustom(0);
    await open("Profiles");
    await userEvent.click(
      await screen.findByRole("button", { name: "Edit Movies" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Movies" });
    await userEvent.click(
      await within(sheet).findByRole("button", { name: "Delete Profile" }),
    );
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete Profile",
      }),
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({ path: "delete custom-1", body: null }),
    );
    expect(await findToast("Deleted Movies")).toBeInTheDocument();
  });
});
