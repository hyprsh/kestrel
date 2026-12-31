# Contributing

Thanks for helping. Kestrel is a TypeScript server on Bun with a React app inside. This page is how to run it, where things live and which conventions to follow.

Before you change code, read [`AGENTS.md`](AGENTS.md) (the working rules) and [`docs/DESIGN.md`](docs/DESIGN.md) for the web UI. The user guides live in [`docs/guide/`](docs/guide/getting-started.md), and a change to what a person sees or sets belongs in them too. Report a security problem privately, as [`SECURITY.md`](SECURITY.md) says.

## Develop

Needs Bun 1.5, `ffprobe` for Import, Go for the Silo plugin's host test and Docker for the compose check.

The repository is one Bun workspace, so one `bun install` and one `bun.lock` cover every package.

```sh
bun install             # every package
bun run                 # list every command
bun run dev:api         # server on :7676, config in .dev/server
bun run dev:web         # Vite dev server with hot reload; proxies /api to :7676
bun run test            # server, web app and Silo plugin tests
bun run check           # every local check; CI runs the tests and the builds
bun run build           # server/dist/kestrel, one executable with the web app in it
bun fmt                 # format the whole repository, with bun fmt's default settings
bun run docs            # check and build the docs site; fails on a dead link or anchor
bun run docs:dev        # serve the docs site with hot reload
bun run docs:shots      # regenerate the screenshots in docs/guide/images from the demo
```

Run `bun run dev:api` and `bun run dev:web` in two terminals, then open the Vite URL.

Without a TMDB key, search and add answer `502 upstream_unavailable`. For development set `KESTREL_TMDB_API_KEY`. A release build embeds the project's keys: `bun run build --define KESTREL_EMBEDDED_TMDB_KEY='"..."' --define KESTREL_EMBEDDED_TVDB_KEY='"..."'`. The default build embeds none.

To see a change with realistic data, no keys and no network, run Kestrel against the fakes in `scripts/demo` (TMDB, TheTVDB, a Newznab indexer and SABnzbd, seeded with a Library); the comment at the top of `scripts/demo/demo.sh` says how.

The screenshots in the [user guides](docs/guide/getting-started.md) come from the same fakes. `bun run docs:shots` rebuilds them in light and dark into `docs/guide/images/` (needs Chrome, Bun and Python 3). Run it when `web/src` changed since they were last refreshed, and commit the result.

The docs site is [Starlight](https://starlight.astro.build), in `docs-site/`. The pages are written where GitHub renders them (`docs/guide/`, `CHANGELOG.md` and this file), and `docs-site/sync.ts` copies them into the site, giving each its title and turning relative links into site or GitHub links. Only the home page, `docs-site/src/content/docs/index.mdx`, is written there. `bun run docs` fails on a dead link or anchor, and `bun run docs:dev` serves the site at <http://localhost:4321/kestrel/> with hot reload. A new guide appears once the sidebar in `docs-site/astro.config.mjs` lists it.

The parser and scoring tests replay data recorded from pinned versions of Radarr and Sonarr. After a newer TRaSH snapshot or a newer pin, record it again with `bun scripts/record-fixtures.ts`, `record-parse.ts` and `record-formats.ts` in `server/`; the last two need Docker or Podman. The [parser](server/test/release/testdata/README.md) and [scoring](server/test/scoring/testdata/README.md) data say how.

## Layout

| Path           | What lives there                                                                                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/`      | The server, see its [README](server/README.md). `src/api/contract/` is the API contract, `trash/` the bundled TRaSH snapshot (MIT).                   |
| `web/`         | The React + Vite + Tailwind web app (shadcn on Base UI). Its API calls are typed from the contract. The server build puts `web/dist` inside.          |
| `silo-plugin/` | The Silo plugin, see its [README](silo-plugin/README.md).                                                                                             |
| `Dockerfile`   | The image: the server and web app as one executable on Alpine, with `ffprobe`, yt-dlp and QuickJS. `docker/entrypoint.sh` drops to `PUID` and `PGID`. |
| `docs/guide/`  | The user guides: Markdown that GitHub renders, with their screenshots in `images/`. The docs site shows them, with `CHANGELOG.md` and this file.      |
| `docs-site/`   | The Starlight docs site: its config, home page and the script that brings in the Markdown.                                                            |
| `scripts/`     | Dev-only tools: the compose check, the TRaSH snapshot refresh and the demo: fake providers, seed data and a headless-browser driver.                  |

## Releases

Publishing a `vX.Y.Z` GitHub release starts the [release workflow](.github/workflows/release.yml). It pushes `ghcr.io/hyprsh/kestrel` for amd64 and arm64, tagged `X.Y.Z`, `X.Y`, `X` and `latest`, and attaches the three Silo plugin binaries, `checksums.txt`, `silo-repository.json` and the third-party notices to the release. To cut one, put its notes at the top of `CHANGELOG.md`, merge that, and publish with `gh release create vX.Y.Z --target <merge SHA> --notes-file <notes>`. The image carries the project's TMDB and TheTVDB keys, from the repository secrets `TMDB_API_KEY` and `TVDB_API_KEY`.

Every push to `main` publishes `ghcr.io/hyprsh/kestrel:edge` ([edge workflow](.github/workflows/edge.yml)). The [docs workflow](.github/workflows/docs.yml) publishes the docs site to GitHub Pages when a release is published; run it by hand (`workflow_dispatch`) for a docs-only fix.

Once a day, unless Settings > General > Updates > "Check GitHub daily" is off, Kestrel asks GitHub (unauthenticated) for the latest release and the published security advisories of `hyprsh/kestrel`. A newer release shows in Health and About. An advisory whose vulnerable range covers the running version raises the "Security fix available" Warning in Needs attention. `dev` and `edge` builds never compare versions. Publish a GHSA to announce a security fix.

## Conventions

- **Contract first.** Declare a route in `server/src/api/contract/`, then answer it ([how](server/README.md)).
- **Tests at the seams.** Server: `bun test` over HTTP against a real temp-dir SQLite, with fakes for outside services. Web app: `bun test` and Testing Library with MSW handlers typed from the contract (`web/src/test/v2.ts`), so a handler that drifts from it does not compile.
- **Migrations.** Add `server/src/db/migrations/NNNN_name.sql` and import it in `server/src/db/migrations.ts`, which lists what runs. Migrations only go forward.
- **Commits** are [Conventional Commits](https://www.conventionalcommits.org/) with all types allowed (`feat fix docs style refactor perf test build ci chore revert`). Squash merges take the PR title as the header. Only `feat`, `fix` and `perf` reach the changelog.
- **Base URL.** `web/index.html` carries `<base href="/" />` and the server rewrites it to `KESTREL_BASE_URL`, so the web app uses relative URLs and the API client resolves against `document.baseURI`.
