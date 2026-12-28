// Parses and scores the recorded data and lists every difference from Go.
//
//	go run server/test/parity/dump.go > /tmp/go.json && bun server/test/parity/compare.ts /tmp/go.json
import { byName, UNKNOWN } from '../../src/release/language.ts'
import { parse, parsePath } from '../../src/release/index.ts'
import type { Kind } from '../../src/release/types.ts'
import { evaluate, matchAll } from '../../src/scoring/evaluate.ts'
import { resolveProfile } from '../../src/scoring/profile.ts'
import { embeddedSnapshot } from '../../src/scoring/snapshot.ts'

const go = await Bun.file(process.argv[2]!).json()

// Go omits empty fields and writes nil slices as null
const canon = (v: any): any => {
  if (Array.isArray(v)) return v.length ? v.map(canon) : undefined
  if (v && typeof v === 'object') {
    const out: any = {}
    for (const k of Object.keys(v).sort()) {
      const c = canon(v[k])
      if (c !== undefined) out[k] = c
    }
    return out
  }
  return v === '' || v === 0 || v === false || v === null ? undefined : v
}
const text = (v: any) => JSON.stringify(canon(v) ?? null)

const diffs: any[] = []
const count: Record<string, number> = {}
const tally = (name: string, same: boolean) => {
  count[`${name} total`] = (count[`${name} total`] ?? 0) + 1
  if (!same) count[`${name} differ`] = (count[`${name} differ`] ?? 0) + 1
}
const attempt = <T>(f: () => T): T | { error: string } => {
  try {
    return f()
  } catch (e) {
    return { error: (e as Error).message }
  }
}

function check(set: string, name: string, want: any, got: any) {
  const same = text(want) === text(got)
  tally(set, same)
  if (same) return
  const fields = !want || !got ? [want ? 'ts: unparseable' : 'go: unparseable'] : [...new Set([...Object.keys(want), ...Object.keys(got)])].filter((k) => text(want[k]) !== text(got[k]))
  diffs.push({ set, name, fields: Object.fromEntries(fields.map((f) => [f, { go: want?.[f], ts: got?.[f] }])) })
}

for (const kind of ['movie', 'series'] as Kind[]) {
  go.names.forEach((n: string, i: number) =>
    check(
      `parse ${kind}`,
      n,
      go.parsed[kind][i],
      attempt(() => parse(n, kind)),
    ),
  )
  for (const [n, want] of Object.entries(go.paths[kind]))
    check(
      `path ${kind}`,
      n,
      want,
      attempt(() => parsePath(n, kind)),
    )
}

const snap = embeddedSnapshot()
const profiles = go.specs.map((s: any) => resolveProfile(snap, s)!)
for (const c of go.cases) {
  const title = {
    ...c.title,
    name: c.title.Name,
    year: c.title.Year,
    originalLanguage: byName.get(c.title.OriginalLanguage.name) ?? UNKNOWN,
  }
  const rel = { parsed: parse(c.name, c.kind)! }
  check(
    `formats ${c.kind}`,
    c.name,
    { matched: [...c.matchAll].sort() },
    {
      matched: matchAll(snap, rel, title)
        .map((f) => f.id)
        .sort(),
    },
  )
  c.verdicts.forEach((want: any, i: number) => {
    const v = evaluate(rel, title, profiles[i])
    check(
      `verdict ${c.kind}`,
      `${c.name} [profile ${i}]`,
      { ...want, matched: [...want.matched].sort() },
      { score: v.score, rejections: v.rejections, matched: v.matched.map((m) => m.id).sort(), languages: v.languages },
    )
  })
}

await Bun.write('/tmp/diffs.json', JSON.stringify(diffs, null, 1))
if (diffs.length) process.exitCode = 1
console.log({ names: go.names.length, profiles: profiles.length, cases: go.cases.length, differences: diffs.length })
console.table(count)
const byField: Record<string, number> = {}
for (const d of diffs) for (const f of Object.keys(d.fields)) byField[`${d.set}: ${f}`] = (byField[`${d.set}: ${f}`] ?? 0) + 1
console.log(byField)
