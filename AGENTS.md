# kestrel

One app for a household that finds, downloads and files movies and series, in place of Radarr and Sonarr.

It is a TypeScript server on Bun 1.5 in `server/`, a React app in `web/` and a Silo plugin in `silo-plugin/`. It was rewritten from Go on the `rewrite` branch, while `main` keeps the Go version.

## The rewrite

- Bun 1.5 is the package manager and the runtime, everywhere. No npm, npx or Node commands.
- Use Bun's own tools (`bun test`, `bun check`, `bun lint`, `bun fmt`, `bun:sqlite`) before adding a package.
- It is a clean break, not a drop-in replacement. Existing installs start fresh and Adopt the files on disk; there is no database import.
- The web app is shadcn on Base UI, preset `b1VlIttI`: components in `web/src/components`, theme tokens in `web/src/theme.css`.
- The docs site is Starlight, in `docs-site/`.
- CI is one job: the web tests and build, the server's type check, tests and build, and the Silo plugin's type check, tests and host test. `bun run check` runs the rest.
- Rewrite work goes to the `rewrite` branch: branch from it and open pull requests into it. `main` stays releasable for fixes to the Go version until the switch.
- No ADRs. The one custom skill is `verify`, in `.claude/skills/`. What was decided goes in this file or beside the code it is about.

## Commands

- Install with `bun install`: one workspace and lockfile for every package
- Run: `bun run dev:api` and `bun run dev:web` in two terminals
- Check: `bun run check`. `bun run` lists the narrower scripts; the server's commands are in `server/README.md`
- Before pushing, run the `verify` skill (`.claude/skills/verify/SKILL.md`)
- One server test: `bun test <file> -t <name>` in `server/`
- With realistic data and no keys: `scripts/demo/demo.sh`, described at its top, and `bun test ./scripts/demo` for the seed. After a change under `web/src`, also run `bun scripts/demo/sweep.mjs <out dir> [screen…]` and look at the phone shots

## Docs

- `docs/PRODUCT.md`: read before adding or changing a feature
- `docs/DESIGN.md`: read before changing the web UI or its text
- `docs/SECURITY.md`: read before touching logins, secrets or anything read from outside
- `docs/PLAN.md`: what is left before the switch, what comes later and what is left out; take out what gets built
- `docs/guide/`: what a person sees and sets; keep it true when that changes
- `CONTRIBUTING.md`: the layout, releases and conventions
- `server/src/api/contract/`: the API contract

## Good to know

- The API contract is TypeScript (`server/README.md` says how to add a route).
- Shipped database migrations are never edited, only added to.
- Commit headers and PR titles are Conventional Commits.
- No real names, keys or household details in the repo, tests included.
