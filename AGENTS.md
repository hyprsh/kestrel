# kestrel

One app for a household that finds, downloads and files movies and series, in place of Radarr and Sonarr.

It is a TypeScript server on Bun 1.5 in `server/`, a React app in `web/` and a Silo plugin in `silo-plugin/`. It was rewritten from Go; the Go version ends at tag `v0.17.0`.

## Product

For one household's media library. One app that finds, downloads and files movies and series, in place of Radarr and Sonarr.

1. One app for both kinds. No second install for TV.
2. A household picks a Profile instead of tuning numbers: TRaSH Guides' scoring is built in.
3. A Title can keep several copies, such as 1080p and 4K, each filled and upgraded on its own.
4. Kestrel files and fills. Who may watch which copy is the media server's choice.
5. Moving in from Radarr and Sonarr must not mean downloading the library again.

Usenet only for now, with SABnzbd. Besides Titles, Kestrel fetches a YouTube link when asked, with yt-dlp. A channel or playlist can be followed, so that new videos come by themselves (#677). A YouTube account is optional: its cookies are asked with only after YouTube refused the server without them. No video is deleted by itself.

Music is being built: it finds, downloads and files albums, as Lidarr does (issue 673). It is off until a music Root folder is set, and nothing shows or changes while it is off.

- An Album is its own thing beside Titles, as a YouTube channel is: no Versions, no Profile, no HD or 4K.
- MusicBrainz alone says what an album is. Deezer is not used: its terms forbid keeping its data.
- Kestrel searches for a Monitored album by itself, at a Title's times, and takes only a Release that is clearly it: FLAC 16-bit, then FLAC 24-bit, then MP3 320 or V0. Three in a row that are no good, and it stops and asks. A person can search and press Grab at any time; what they picked is never replaced by itself.
- Files go to `Artist/Album/01 - Title`, with several discs `101 - Title`. Files from usenet keep their tags as they are; files made from YouTube get MusicBrainz's. An Import makes a new album folder or nothing: it takes all tracks or none and never overwrites.
- Usenet comes first. For an album it lacks, the user can press a button to fetch it from YouTube, sees what was found and confirms. Kestrel never does that by itself.
- Radio plays already in the music folder are left alone. Silo plays no music, so it is told nothing and sends no Requests for it.
- Not for music: torrents, SoulSeek, single tracks, whole discographies in one download.

Left out:

- IMDb and Rotten Tomatoes ratings. Neither has a free API, and OMDb needs a key from every user. TMDB's score is shown.
- Torrents.
- Changing Custom Format Scores. Profiles use TRaSH's.
- Renaming, merging and splitting Members, unless one person turns out to show up twice.

## Stack and conventions

- Bun 1.5 is the package manager and the runtime, everywhere. No npm, npx or Node commands.
- Use Bun's own tools (`bun test`, `bun check`, `bun lint`, `bun fmt`, `bun:sqlite`) before adding a package.
- It is a clean break, not a drop-in replacement. Existing installs start fresh and Adopt the files on disk; there is no database import.
- The web app is shadcn on Base UI, preset `b1VlIttI`: components in `web/src/components`, theme tokens in `web/src/theme.css`.
- The docs site is Starlight, in `docs-site/`.
- CI is one job: the web tests and build, the server's type check, tests and build, and the Silo plugin's type check, tests and host test. `bun run check` runs the rest.
- Branch from `main` and open pull requests into it. Every push to `main` publishes the `:edge` image, so ask the owner before merging.
- No ADRs. The one custom skill is `verify`, in `.agents/skills/`. What was decided goes in this file or beside the code it is about.

## Commands

- Install with `bun install`: one workspace and lockfile for every package
- Run: `bun run dev:api` and `bun run dev:web` in two terminals
- Check: `bun run check`. `bun run` lists the narrower scripts; the server's commands are in `server/README.md`
- Before pushing, run the `verify` skill (`.agents/skills/verify/SKILL.md`)
- One server test: `bun test <file> -t <name>` in `server/`
- With realistic data and no keys: `scripts/demo/demo.sh`, described at its top, and `bun test ./scripts/demo` for the seed. After a change under `web/src`, also run `bun scripts/demo/sweep.mjs <out dir> [screen…]` and look at the phone shots

## Deploy

Merging to `main` publishes `ghcr.io/hyprsh/kestrel:edge`, and the owner's server pulls it in its nightly update. A build can migrate the database, which an older one then can't open.

## Docs

- `docs/DESIGN.md`: read before changing the web UI, its text or a name in the code
- `docs/SECURITY.md`: read before touching logins, secrets or anything read from outside
- `docs/guide/`: what a person sees and sets; keep it true when that changes
- `CONTRIBUTING.md`: the layout, releases and conventions
- `server/src/api/contract/`: the API contract

## Good to know

- The API contract is TypeScript (`server/README.md` says how to add a route).
- Shipped database migrations are never edited, only added to.
- PR titles are Conventional Commits too.
