# Prototype: release parsing and scoring in TypeScript

A throwaway that answers one question for the rewrite: can `internal/release` and
`internal/scoring` run on Bun 1.5 and behave like the Go code? It can. It is not
the module the server will use.

## Run it

From the repository root (Go is needed to ask the Go code for its answers):

```sh
bun install --cwd prototype/release-scoring
go run prototype/release-scoring/gen/dump.go > /tmp/go.json
bun prototype/release-scoring/compare.ts /tmp/go.json      # add: native | own
bun prototype/release-scoring/bench.ts                     # add: native | own
```

`fuzz.ts` and `stress.ts` write names to pass to `gen/dump.go`; their first lines
say how. `gen/extract.go` rewrites `src/patterns.gen.ts` from the Go source, so
no regex is retyped; run `bun fmt` on it after.

CI runs `dump.go` and `compare.ts`, so a change to the Go parser or
scoring that the TypeScript does not follow fails the build.

## Match rate against Go (Bun 1.5.0)

| Data | Compared | Differ |
|---|---|---|
| Every string in `internal/release/testdata` (6,146), each as Movie and Series | 12,292 parses, 212 paths | 0 |
| Matched Custom Formats, `internal/scoring/testdata` | 1,407 names | 0 |
| Verdicts: the same names under 65 Profiles | 91,455 | 0 |
| 60,000 new names spliced from the recorded ones (two seeds), as both kinds | 120,000 parses, about 4,000 paths | 100 |
| 180 hostile names of 220 characters, as both kinds | 360 parses | 0 |

Every whole field of the parse is compared, not only what the Go tests check.
The daily-episode date check reads the clock in both.

## Mismatches, all on the spliced names

- **`İ` (U+0130), nearly all of them.** Go's regexp2 lowercases it to `i`, so
  `[a-z]` matches it; JavaScript does not. Shows up in `releaseGroup`,
  `simpleReleaseTitle` and once or twice as parseable in one language only.
  .NET's invariant casing does not fold it either as far as I know, but I did
  not check that against Radarr.
- **Characters outside the BMP (emoji), 6.** regexp2 counts runes, JavaScript
  (like .NET) UTF-16 units, so `releaseTokens` can start mid-character and the
  `A Movie` placeholder lands one place off.

## Where JavaScript regexes differ from .NET, and what covers it

| Gap | Covered by |
|---|---|
| A repeated group keeps only its last capture (`S01E05E06`) | `src/engine.ts` re-reads the captures. Without it (`native`), 74 of 6,146 Series parses differ in episodes, titles or year |
| `\w`, `\d`, `\b` are ASCII | a second Unicode form of the pattern, used for non-ASCII input |
| The same group name twice, `(?>…)`, `(?i)` mid-pattern, x mode | rewritten by `src/dotnet.ts` |
| **No match timeout** | nothing in `RegExp`, see below |

`node:vm`'s `timeout` and `Worker.terminate()` both failed to interrupt a running
regex; a `vm` call reported the timeout only after the match had finished. After
a large amount of backtracking JavaScriptCore also gives up and answers "no
match" without an error. What can bound a parse:

1. **Cap the name length** (recommended). The slowest hostile name took 0.6 s,
   at 70, 220 and 470 characters alike, all of them non-ASCII. Usenet and file
   names are about 255 at most. This is measured, not proven.
2. **`own` engine**, `src/engine.ts` for every match: a real deadline, about 13
   to 40 times slower.
3. **A child process** that can be killed. Not tried.

Custom Format regexes come from TRaSH and change with each sync, so option 1
rests on trusting that source. A sync could time each new pattern against
hostile names and refuse a slow one.

## Speed

Microseconds per release, one thread, 4-core Xeon 2.6 GHz, warm.

| | Go 1.27 | Bun hybrid | Bun own |
|---|---|---|---|
| Parse a Movie | 139 | 68 | 1,037 |
| Parse a Series | 153 | 121 | 1,599 |
| Evaluate under a Profile, Movie / Series | 22 / 14 | 41 / 35 | 1,607 / 681 |
| Match all Custom Formats, Movie / Series | 34 / 42 | 244 / 239 | 6,077 / 5,859 |

Loading the TRaSH snapshot takes 25 ms in both. The first pass in Bun, with cold
regexes, took 0.45 s for the Movie corpus and 1 s for the Series one. Matching
is slower because Go's `matcher.go` (2,143 non-blank lines of shortcuts) is not
ported; nothing here has been tuned.

## Left out

The household Overlay (quality ladders, minimum score, size limits), the cleanup
helpers for Library titles other than those scoring calls, and validation and
error messages for a broken TRaSH snapshot.
