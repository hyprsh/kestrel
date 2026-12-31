#!/usr/bin/env bash
# Dev-only: refresh the embedded TRaSH snapshot in server/trash from
# a checkout of TRaSH-Guides/Guides.
#
#   git clone --depth 1 https://github.com/TRaSH-Guides/Guides.git /tmp/trash-guides
#   scripts/update-trash-snapshot.sh /tmp/trash-guides
#
# The snapshot is docs/json/{radarr,sonarr}/{cf,cf-groups,quality-profiles}
# plus TRaSH's MIT LICENSE and the commit it was taken from. The golden test
# wants data recorded from the same commit (server/test/scoring/testdata/README.md).
set -euo pipefail

src="${1:?usage: update-trash-snapshot.sh <TRaSH Guides checkout>}"
dest="$(cd "$(dirname "$0")/.." && pwd)/server/trash"

rm -rf "$dest"
for app in radarr sonarr; do
  mkdir -p "$dest/$app"
  for dir in cf cf-groups quality-profiles; do
    cp -R "$src/docs/json/$app/$dir" "$dest/$app/$dir"
  done
done
cp "$src/LICENSE" "$dest/LICENSE"
git -C "$src" rev-parse HEAD > "$dest/COMMIT"
TZ=UTC git -C "$src" log -1 --date=format-local:%Y-%m-%dT%H:%M:%SZ --format=%cd > "$dest/COMMITTED_AT"
echo "snapshot at $(cat "$dest/COMMIT")"
echo "now run: cd server && bun scripts/gen-trash.ts && bun scripts/gen-notices.ts && bun scripts/record-formats.ts"
