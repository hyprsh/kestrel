// bun sweep.mjs <out dir> [screen…] [--dark]
// Shoots every screen of the demo Kestrel at a phone (390x844) and a desktop (1440x900) width
// as <screen>-390.png and <screen>-1440.png (<screen>-390-dark.png with --dark), prints one line
// per screen and exits 1 when a page scrolls sideways. Start the demo first (demo.sh start).
// Naming screens shoots only those; `bun sweep.mjs --list` prints the names.
import { mkdirSync } from "node:fs";
import { open, wait } from "./lib.mjs";

// The Settings pages; an old section id (indexers, plex, security…) also opens its page.
const settings = [
  "general",
  "profiles",
  "library",
  "downloads",
  "media-servers",
  "account",
  "access",
  "about",
];
const widths = [
  { w: 390, h: 844 },
  { w: 1440, h: 900 },
];

// Opens the command menu, from the top bar's Search or add or a phone's Search tab.
async function onYoutube(h) {
  await h.page.getByRole("button", { name: "Get from YouTube…" }).click();
  await h.page
    .getByRole("group", { name: /^Songs for a Long Winter/ })
    .waitFor();
}

async function menuOpen(h) {
  await h.page
    .locator('[aria-label^="Search or Add"], [data-dock] [aria-haspopup]')
    .locator("visible=true")
    .first()
    .click();
  await h.page.getByRole("combobox").waitFor();
  await wait(400);
}

// The command menu on Drug Lords' page: searched, then its result opened.
async function menuTitle(h) {
  await menuOpen(h);
  await h.page.keyboard.type("drug lords");
  await h.page
    .getByRole("option", { name: /Drug Lords/ })
    .first()
    .click();
  await h.page.getByRole("option", { name: /^HD/ }).waitFor();
}

// A screen is an address, or an object with the address (a function of the Title ids), a step that
// gets the screen to its state, and phoneOnly for the More screen, which only a phone has.
const screens = {
  overview: "/",
  library: "/library",
  "title-movie": { path: (ids) => `/library/${ids.movie}` },
  "title-series": { path: (ids) => `/library/${ids.series}` },
  // A Movie with a Version downloading, which the Versions card and the Files row both show.
  "title-movie-downloading": {
    path: (ids) => `/library/${ids.downloading ?? ids.movie}`,
  },
  "library-music": "/library?q=kind:music",
  album: { path: (ids) => `/library/music/${ids.album}` },
  "album-filed": { path: (ids) => `/library/music/${ids.filed}` },
  "album-downloading": { path: (ids) => `/library/music/${ids.fetched}` },
  "album-waiting": { path: (ids) => `/library/music/${ids.waiting}` },
  "album-releases": {
    path: (ids) => `/library/music/${ids.album}`,
    prepare: async (h) => {
      await h.page.getByRole("button", { name: "Search Releases" }).click();
      await h.page.getByRole("list", { name: "Releases" }).waitFor();
    },
  },
  // What YouTube has of an album it has whole, the question before it is downloaded, and one that is not the same.
  "album-youtube": {
    path: (ids) => `/library/music/${ids.album}`,
    prepare: onYoutube,
  },
  "album-youtube-ask": {
    path: (ids) => `/library/music/${ids.album}`,
    prepare: async (h) => {
      await onYoutube(h);
      await h.page.getByRole("button", { name: "Download…" }).click();
      await h.page.getByRole("dialog").waitFor();
    },
  },
  "album-youtube-differs": {
    path: (ids) => `/library/music/${ids.album}`,
    prepare: async (h) => {
      const track = (title, length_ms, problem, expected_ms = null) => ({
        title,
        length_ms,
        problem,
        expected_ms,
      });
      await h.page.route("**/api/v2/music/albums/*/youtube", (route) =>
        route.fulfill({
          json: {
            items: [
              {
                id: "x",
                title: "Songs for a Long Winter (Live at the Old Town Hall)",
                artist: "Copper & Pine",
                fits: false,
                tracks: [
                  track("First Snow", 233000, null),
                  track("Woodsmoke", 331000, "length", 251000),
                  track("Applause and a Few Words to the Town", 61000, "other"),
                ],
                missing: [
                  { title: "Candle", length_ms: 142000 },
                  { title: "Thaw", length_ms: null },
                ],
              },
            ],
          },
        }),
      );
      await onYoutube(h);
    },
  },
  "library-youtube": "/library?q=kind:youtube",
  // One that follows its channel and a playlist, one with no video yet, and the dialog that follows.
  youtube: { path: (ids) => `/library/youtube/${ids.youtube}` },
  "youtube-empty": { path: (ids) => `/library/youtube/${ids.youtubeEmpty}` },
  "youtube-follow": {
    path: (ids) => `/library/youtube/${ids.youtube}`,
    prepare: async (h) => {
      await h.page
        .getByRole("button", { name: "Follow Sea Songs", exact: true })
        .click();
    },
  },
  upcoming: "/upcoming",
  requests: "/requests",
  activity: "/activity",
  health: "/health",
  stats: "/stats",
  space: "/space",
  log: "/log",
  ...Object.fromEntries(
    settings.map((s) => [`settings-${s}`, `/settings/${s}`]),
  ),
  // The Settings list (a phone's list of sections), a page with unsaved changes (the Save bar) and a Profile's sheet.
  "settings-list": "/settings",
  "settings-save-bar": {
    path: "/settings/general",
    prepare: async (h) =>
      h.page
        .getByRole("combobox", { name: "Season order" })
        .selectOption("newest_first"),
  },
  "settings-profile-sheet": {
    path: "/settings/profiles",
    prepare: async (h) =>
      h.page
        .getByRole("button", { name: /^Edit / })
        .first()
        .click(),
  },
  // The command menu: opened, a search that finds TMDB results, a result's page and one of its choice lists.
  menu: { path: "/", prepare: menuOpen },
  "menu-search": {
    path: "/",
    prepare: async (h) => {
      await menuOpen(h);
      await h.page.keyboard.type("drug lords");
      await h.page
        .getByRole("option", { name: /Drug Lords/ })
        .first()
        .waitFor();
    },
  },
  "menu-albums": {
    path: "/",
    prepare: async (h) => {
      await menuOpen(h);
      await h.page.keyboard.type("lantern keepers");
      await h.page.getByRole("option", { name: /Inland/ }).waitFor();
    },
  },
  "menu-album": {
    path: "/",
    prepare: async (h) => {
      await menuOpen(h);
      await h.page.keyboard.type("inland");
      await h.page.getByRole("option", { name: /Inland/ }).click();
    },
  },
  "menu-album-link": {
    path: "/",
    prepare: async (h) => {
      await menuOpen(h);
      await h.page.keyboard.insertText("https://www.deezer.com/album/5");
      await h.page.getByRole("option", { name: /Inland/ }).waitFor();
    },
  },
  "menu-title": { path: "/", prepare: menuTitle },
  "menu-choice": {
    path: "/",
    prepare: async (h) => {
      await menuTitle(h);
      await h.page.getByRole("option", { name: /^Monitor/ }).click();
    },
  },
  "menu-youtube": {
    path: "/",
    prepare: async (h) => {
      await menuOpen(h);
      await h.page.keyboard.insertText("https://www.youtube.com/@demo");
      await h.page.getByRole("option", { name: /^Download from/ }).click();
    },
  },
  "phone-more": { path: "/more", phoneOnly: true },
};

const argv = process.argv.slice(2);
if (argv.includes("--list")) {
  console.log(Object.keys(screens).join("\n"));
  process.exit(0);
}
const dark = argv.includes("--dark");
const [out, ...names] = argv.filter((a) => a !== "--dark");
if (!out) {
  console.error(
    "usage: bun sweep.mjs <out dir> [screen…] [--dark]   (--list names the screens)",
  );
  process.exit(2);
}
const unknown = names.filter((n) => !(n in screens));
if (unknown.length) {
  console.error(`unknown screen ${unknown.join(", ")}; --list names them`);
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const h = await open({ theme: dark ? "dark" : "light" });
let overflowed = 0;
try {
  const titles = await h.page.evaluate(async () =>
    (await fetch("api/v2/titles")).json(),
  );
  const list = Array.isArray(titles)
    ? titles
    : (titles.titles ?? titles.items ?? []);
  const { albums } = await h.page.evaluate(async () =>
    (await fetch("api/v2/music/albums")).json(),
  );
  const { channels } = await h.page.evaluate(async () =>
    (await fetch("api/v2/youtube/channels")).json(),
  );
  const ids = {
    youtube: channels.find((c) => c.title === "Harbour Tales")?.id,
    youtubeEmpty: channels.find((c) => c.title === "Tiny Workshop")?.id,
    // The one with two discs.
    album: albums.find((a) => a.title === "Songs for a Long Winter")?.id,
    filed: albums.find((a) => a.title === "Harbour Lights")?.id,
    fetched: albums.find((a) => a.title === "Night Bus EP")?.id,
    waiting: albums.find((a) => a.title === "Paper Planets")?.id,
    movie: list.find((t) => t.kind === "movie")?.id,
    series: list.find((t) => t.kind === "series")?.id,
    downloading: list.find((t) => t.title === "Paddington in Peru")?.id,
  };
  if (!ids.movie || !ids.series)
    throw new Error(
      "the demo has no Movie and Series Title; is it seeded (demo.sh start)?",
    );

  for (const name of names.length ? names : Object.keys(screens)) {
    const s =
      typeof screens[name] === "string"
        ? { path: screens[name] }
        : screens[name];
    const cells = [];
    for (const { w, h: ht } of widths) {
      if (s.phoneOnly && w > 390) continue;
      await h.page.setViewportSize({ width: w, height: ht });
      await h.page.goto(
        h.base + (typeof s.path === "function" ? s.path(ids) : s.path),
        { waitUntil: "domcontentloaded" },
      );
      await h.page
        .locator('[aria-label^="Search or Add"], [data-dock] [aria-haspopup]')
        .first()
        .waitFor();
      await wait(800);
      if (s.prepare) {
        await s.prepare(h);
        await wait(500);
      }
      const [scroll, inner] = await h.page.evaluate(() => [
        document.documentElement.scrollWidth,
        window.innerWidth,
      ]);
      const over = scroll > inner;
      if (over) overflowed++;
      await h.shot(`${out}/${name}-${w}${dark ? "-dark" : ""}.png`);
      cells.push(`${w}: ${over ? `OVERFLOW ${scroll}>${inner}` : "ok"}`);
    }
    console.log(`${name.padEnd(24)} ${cells.join("   ")}`);
  }
} finally {
  await h.close();
}
if (overflowed) {
  console.error(`${overflowed} shot(s) scroll sideways`);
  process.exit(1);
}
