// "Check GitHub for updates": the latest release and the published security advisories, asked once a day. The switch
// (default on) also covers the daily TRaSH check.
import type { Store } from "../db/store.ts";
import type { Issues } from "../health/health.ts";
import type { History } from "../history/history.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import type { Documents } from "../settings/documents.ts";
import { recordChange } from "../settings/changes.ts";

export const githubApi = "https://api.github.com";
const repo = "hyprsh/kestrel";
const hour = 3_600_000;

export const switchKey = "check_github_updates";
const stateKey = "update_check";

/** What the last check found. */
export interface Found {
  /** Without the leading v; "" while there is no release. */
  latest: string;
  url: string;
  checkedAt: number;
  /** The version that asked: its warnings mean nothing after an upgrade. */
  running: string;
}

// "v1.2.3", "1.2.3" or "1.2.3-rc.1"; the suffix is ignored. Dev and edge builds are not versions.
const version = (text: string) =>
  /^v?(\d+\.\d+\.\d+)(?:[-+].*)?$/.exec(text.trim())?.[1];

/** Whether `release` is newer than the running version. */
export function newer(release: string, running: string): boolean {
  const r = version(release);
  const v = version(running);
  return !!r && !!v && Bun.semver.order(r, v) > 0;
}

/** Whether an advisory's range, such as ">= 0.1.0, < 0.3.2", takes in the version. An unreadable one covers nothing. */
export function covers(range: string, running: string): boolean {
  const v = version(running);
  if (!v) return false;
  return range.split(",").every((clause) => {
    const [, op = "=", bound = ""] =
      /^\s*(>=|<=|==|>|<|=)?\s*(\S+)\s*$/.exec(clause) ?? [];
    const b = version(bound);
    if (!b) return false;
    const c = Bun.semver.order(v, b);
    return op === ">="
      ? c >= 0
      : op === "<="
        ? c <= 0
        : op === ">"
          ? c > 0
          : op === "<"
            ? c < 0
            : c === 0;
  });
}

interface Advisory {
  ghsa_id: string;
  state?: string;
  vulnerabilities?: {
    vulnerable_version_range?: string;
    patched_versions?: string | null;
  }[];
}

export interface ReleaseCheckDeps {
  store: Store;
  documents: Documents;
  history: History;
  issues: Issues;
  /** The running version. */
  version: string;
  /** GitHub's API root. Without one GitHub is never asked, so no test asks it. */
  api?: string;
  now?: () => number;
}

export function createReleaseCheck({
  documents,
  history,
  issues,
  version: running,
  api,
  now = Date.now,
}: ReleaseCheckDeps) {
  const enabled = () => documents.get<boolean>(switchKey) ?? true;
  const found = () => documents.get<Found | null>(stateKey) ?? null;

  // Off takes back what an earlier check showed.
  function forget(): void {
    documents.put(stateKey, null);
    issues.clearExcept("security_fix_available");
  }

  async function get<T>(path: string, signal: AbortSignal): Promise<T | null> {
    const response = await fetch(`${api}/repos/${repo}${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": `kestrel/${running}`,
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (response.status === 200) return (await response.json()) as T;
    await response.body?.cancel();
    // No release yet.
    if (response.status === 404) return null;
    if (response.status === 403 || response.status === 429)
      throw new Error(
        "GitHub rate limit reached; trying again at the next check",
      );
    throw new Error(`GitHub answered ${response.status}`);
  }

  async function check(signal: AbortSignal): Promise<void> {
    if (!api) return;
    const release = await get<{ tag_name: string; html_url: string }>(
      "/releases/latest",
      signal,
    );
    const advisories =
      (await get<Advisory[]>("/security-advisories", signal)) ?? [];
    // Switched off while GitHub was answering.
    if (!enabled()) return;
    documents.put(stateKey, {
      latest: release?.tag_name.replace(/^v/, "") ?? "",
      url: release?.html_url ?? "",
      checkedAt: now(),
      running,
    } satisfies Found);

    const keep: string[] = [];
    for (const a of advisories) {
      if (a.state && a.state !== "published") continue;
      const hit = a.vulnerabilities?.find((v) =>
        covers(v.vulnerable_version_range ?? "", running),
      );
      if (!hit) continue;
      const key = `security_fix:${a.ghsa_id}`;
      keep.push(key);
      const patched = hit.patched_versions?.replace(/^[\s>=v]+/, "");
      const message = `Kestrel ${running} has a security fix: ${a.ghsa_id}${patched ? `, update to >= ${patched}` : ""}`;
      issues.raise({
        key,
        kind: "security_fix_available",
        severity: "warning",
        message,
      });
    }
    issues.clearExcept("security_fix_available", keep);
  }

  // The loop looks hourly and asks once a day; a check that failed is tried again at the next look.
  async function run({ signal }: Pass): Promise<void> {
    if (!enabled()) return forget();
    const last = found();
    if (last && last.running === running && now() - last.checkedAt < 24 * hour)
      return;
    await check(signal);
  }

  const loop: Loop = {
    name: "updates",
    run,
    everyMs: hour,
    runsEveryMs: 24 * hour,
    disabledBy: () => (enabled() ? null : "github_check"),
  };

  return {
    loop,
    enabled,
    /** Flips the switch and records it; true when it was flipped. */
    setEnabled(on: boolean, reason?: string): boolean {
      if (on === enabled()) return false;
      documents.put(switchKey, on);
      if (!on) forget();
      recordChange(history, [`updates.${switchKey}`], reason);
      return true;
    },
    checkedAt: () => (enabled() ? (found()?.checkedAt ?? null) : null),
    /** The newer release to offer, if there is one. Compared now: a stored result may predate an upgrade. */
    update(): { version: string; url: string } | null {
      const last = enabled() ? found() : null;
      return last?.latest && newer(last.latest, running)
        ? { version: last.latest, url: last.url }
        : null;
    },
  };
}

export type ReleaseCheck = ReturnType<typeof createReleaseCheck>;
