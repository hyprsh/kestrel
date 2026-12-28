.DEFAULT_GOAL := help
.PHONY: help install test test-server test-web test-silo build web-build dev-api dev-web fmt lint typecheck compose-check commit-check hooks docs docs-dev docs-shots check

# Without them the build calls itself dev and embeds no TMDB or TheTVDB key.
VERSION ?=
COMMIT ?=
TMDB_API_KEY ?=
TVDB_API_KEY ?=
define-if = $(if $($(2)),--define $(1)='"$($(2))"')

help: ## List the dev commands
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-15s %s\n", $$1, $$2}'

install: ## Install what the server, web app and Silo plugin need
	bun install --cwd web
	bun install --cwd server
	bun install --cwd silo-plugin

test: test-server test-web test-silo ## Run all tests

test-server: ## Server tests, compiled ahead of time as CI runs them (the probe tests skip without ffmpeg and ffprobe)
	cd server && bun test --aot

test-web: ## Web app tests (bun test + MSW)
	cd web && bun run test

test-silo: ## Silo plugin tests, and the compiled plugin under Silo's host (needs Go)
	cd silo-plugin && bun run test && bun run hostcheck

web-build: ## Build the web app into web/dist
	cd web && bun run build

build: web-build ## Build server/dist/kestrel, one executable with the web app in it
	cd server && bun run build $(call define-if,KESTREL_VERSION,VERSION) $(call define-if,KESTREL_COMMIT,COMMIT) $(call define-if,KESTREL_EMBEDDED_TMDB_KEY,TMDB_API_KEY) $(call define-if,KESTREL_EMBEDDED_TVDB_KEY,TVDB_API_KEY)

dev-api: ## Run the server on :7676 with a local config dir in .dev/server
	cd server && KESTREL_DATA_DIR=$(CURDIR)/.dev/data bun run dev

dev-web: ## Run the Vite dev server (proxies /api to :7676, so run `make dev-api` too)
	cd web && bun run dev

fmt: ## Format the web app and the server
	cd web && bun run fmt
	cd server && bun fmt src test

lint: ## Server and Silo plugin types, lint and format; web prettier, knip and the chrome check
	cd server && bun run check
	cd silo-plugin && bun run check
	cd web && bun run fmt:check
	cd web && bun run knip
	cd web && bun run chrome

typecheck: ## TypeScript typecheck of the web app
	cd web && bun run typecheck

compose-check: ## Validate the README's reference compose.yaml with `docker compose config`
	@awk '/^```yaml compose.yaml/{f=1;next} /^```/{f=0} f' README.md > $${TMPDIR:-/tmp}/kestrel-compose.yaml
	@test -s $${TMPDIR:-/tmp}/kestrel-compose.yaml || { echo "no compose.yaml block in README.md"; exit 1; }
	docker compose -f $${TMPDIR:-/tmp}/kestrel-compose.yaml config --quiet

commit-check: ## Check a commit header or PR title: echo "feat: x" | make commit-check
	@scripts/check-commit-header.sh

# core.hooksPath replaces .git/hooks, so hooks installed there (such as lefthook's) stop running.
hooks: ## Check commit headers on commit (.githooks/commit-msg)
	git config core.hooksPath .githooks

# The docs site has its own package in docs-site/ and needs Bun 1.5.
docs: ## Check and build the docs site into docs-site/dist; fails on a dead link or anchor
	cd docs-site && bun install --frozen-lockfile && bun fmt --check && bun test && bun run build && bun check

docs-dev: ## Serve the docs site at http://localhost:4321/kestrel/ with hot reload
	cd docs-site && bun install --frozen-lockfile && bun run dev

docs-shots: ## Regenerate the screenshots in docs/guide/images from the demo fakes, light and dark (needs Chrome, bun, python3)
	scripts/demo/docs-shots.sh

check: lint typecheck test compose-check docs ## Every local check; CI runs the tests and the builds
