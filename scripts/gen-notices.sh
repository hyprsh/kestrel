#!/usr/bin/env bash
# Regenerate internal/notices/THIRD_PARTY_NOTICES.md: Go module licences via
# go-licenses, npm production dependencies via bun, plus the ported Radarr/Sonarr
# code and the bundled TRaSH data. Needs network for the first run and
# `bun install` in web/. CI checks the file against its inputs (see notices_test.go).
#
#   scripts/gen-notices.sh
set -euo pipefail

cd "$(dirname "$0")/.."
GO_LICENSES="github.com/google/go-licenses/v2@v2.0.1"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

go run "$GO_LICENSES" save ./cmd/... --ignore github.com/hyprsh/kestrel --save_path "$tmp/go" --force 2>/dev/null
# Install the production dependencies alone, and list every package that lands in node_modules.
mkdir "$tmp/web"
cp web/package.json web/bun.lock "$tmp/web/"
(cd "$tmp/web" && bun install --production --frozen-lockfile --ignore-scripts >/dev/null)
find "$tmp/web/node_modules" -name package.json | grep -E '/node_modules/(@[^/]+/)?[^/@.][^/]*/package\.json$' |
  sed 's|/package\.json$||' > "$tmp/npm.txt"
go run ./scripts/gen-notices -go-licenses "$tmp/go" -npm-paths "$tmp/npm.txt" -out internal/notices/THIRD_PARTY_NOTICES.md
echo "wrote internal/notices/THIRD_PARTY_NOTICES.md"
