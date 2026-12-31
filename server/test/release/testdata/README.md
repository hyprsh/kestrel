# Parser test data

`src/release` is a port of Radarr's parser (Movies) and Sonarr's (Series), from these pins. Radarr, Sonarr and the port
are GPL-3.0.

| | Radarr | Sonarr |
|---|---|---|
| Release | `v5.28.0.10274` | `v4.0.20.3014` |
| Commit | `54cbbe05d976ac053744012f8b48d44e384e2d41` | `cab419ade8ac7fcab5bf80394ee492abd35d5f5a` |
| Image used for the golden files | `ghcr.io/hotio/radarr:release-5.28.0.10274` | `ghcr.io/hotio/sonarr:release-4.0.20.3014` |
| Image digest | `sha256:42ca21d9bab4df84af1898e7256256b85a04b207e72c620ac382ac4151d65dd0` | `sha256:afc94d6134d3e21162bc86b82afee332c7555bedf4a29b710edcd794c9c38e1d` |

- `radarr/` and `sonarr/` hold the `[TestCase]` and `[TestCaseSource]` rows of the two programs' own NUnit suites
  (`src/NzbDrone.Core.Test/ParserTests/`), extracted unchanged.
- `golden/radarr-parse.json` and `golden/sonarr-parse.json` hold what each program's `GET /api/v3/parse` answered for
  every name in the fixtures plus `golden/corpus-extra*.txt`.

## Recording it again

In `server/`, with a checkout of the pinned release and docker or podman:

```sh
git clone --depth 1 --branch v5.28.0.10274 https://github.com/Radarr/Radarr.git ~/.cache/radarr
git clone --depth 1 --branch v4.0.20.3014 https://github.com/Sonarr/Sonarr.git ~/.cache/sonarr
bun scripts/record-fixtures.ts radarr ~/.cache/radarr   # radarr/
bun scripts/record-fixtures.ts sonarr ~/.cache/sonarr   # sonarr/
bun scripts/record-parse.ts                             # golden/*-parse.json, from throwaway containers
```

With the pins above, this reproduces the committed files byte for byte.

To move to a newer Radarr or Sonarr, change the pin in `scripts/arr.ts`, the table above, the one in
`../../scoring/testdata/README.md` and the commit in `../golden.test.ts`, then run these and `bun scripts/record-formats.ts`.
Only the fixtures that have a file here are read; for a new one, add an empty `<Fixture>.json` first.
