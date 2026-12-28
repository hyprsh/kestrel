# kestrel

One app for a household that finds, downloads and files movies and series, in place of Radarr and Sonarr.

It is being rewritten in TypeScript on Bun 1.5. Until that replaces it, the Go server in `cmd` and `internal` is Kestrel, with the React app in `web`.

## The rewrite

- Bun 1.5 is the package manager and the runtime, everywhere. No npm, npx or Node commands.
- New server code is TypeScript. Use Bun's own tools (`bun test`, `bun check`, `bun lint`, `bun fmt`, `bun:sqlite`) before adding a package.
- It is a clean break, not a drop-in replacement: the API, database schema and config may be redesigned. Existing installs start fresh and Adopt the files on disk; there is no database import.
- The web app is shadcn on Base UI, preset `b1VlIttI`: components in `web/src/components`, theme tokens in `web/src/theme.css`.
- The docs move to Starlight and stay in this repo.
- CI is one job: the Go build and tests, the web tests and build, the type check and tests in `server/`, and the Silo plugin's type check, tests and host test. `make check` runs the rest.
- Rewrite work goes to the `rewrite` branch: branch from it and open pull requests into it. `main` stays releasable for fixes to the Go version until the switch.
- No ADRs and no custom skills. What was decided goes in this file or beside the code it is about.

## Commands

- Install with `bun install --cwd web`, and `bun install --cwd scripts/demo` for the demo
- Run: `make dev-api` and `make dev-web` in two terminals
- The TypeScript server is in `server/`; its commands are in `server/README.md`. `make dev-api` runs it, `make check` does not check it yet
- Check: `make check` (commit generated output first: the drift check fails on uncommitted changes). `make help` lists the narrower targets
- One Go test: `go test ./internal/<module> -run <name>`
- With realistic data and no keys: `scripts/demo/demo.sh`, described at its top, and `bun test ./scripts/demo` for the seed. After a change under `web/src`, also run `bun scripts/demo/sweep.mjs <out dir> [screen…]` and look at the phone shots

## Docs

- `docs/PRODUCT.md`: read before adding or changing a feature
- `docs/DESIGN.md`: read before changing the web UI or its text
- `docs/SECURITY.md`: read before touching logins, secrets or anything read from outside
- `docs/PLAN.md`: what comes later, what was decided and what is left out; take out what gets built
- `docs/guide/`: what a person sees and sets; keep it true when that changes
- `CONTRIBUTING.md`: the layout, releases and conventions
- `api/openapi.yaml`: the API contract

## Good to know

- In `server/` the API contract is TypeScript (see its README). In the Go server, spec first: change `api/openapi.yaml`, run `make generate`, then implement. Never edit generated code.
- Go packages call only downwards, and only `jobs` strings modules together.
- Shipped database migrations are never edited, only added to.
- Commit headers and PR titles are Conventional Commits, checked by `printf '%s\n' "<title>" | make commit-check`.
- No real names, keys or household details in the repo, tests included.
