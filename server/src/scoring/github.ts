// TRaSH-Guides/Guides over GitHub's unauthenticated API: one call for the newest commit and one tarball per update.

export interface Ref {
  commit: string;
  /** RFC 3339 */
  committedAt: string;
}

export interface Commit {
  sha: string;
  /** the first line */
  message: string;
}

/** "radarr/cf/name.json" and the like, to their text */
export type TrashFiles = Record<string, string>;

export interface TrashSource {
  /** the newest commit */
  latest(signal: AbortSignal): Promise<Ref>;
  /** the JSON of a commit that Kestrel reads */
  download(ref: Ref, signal: AbortSignal): Promise<TrashFiles>;
  /** the commits after `from` up to `to` that touch the JSON, newest first */
  commits(from: Ref, to: string, signal: AbortSignal): Promise<Commit[]>;
}

export const compareUrl = (from: string, to: string) =>
  `https://github.com/TRaSH-Guides/Guides/compare/${from}...${to}`;

const wanted =
  /^[^/]+\/docs\/json\/((?:radarr|sonarr)\/(?:cf|cf-groups|quality-profiles)\/[^/]+\.json)$/;
const maxFile = 8 << 20;

export function github(baseUrl = "https://api.github.com"): TrashSource {
  const base = `${baseUrl}/repos/TRaSH-Guides/Guides`;
  async function get(
    url: string,
    signal: AbortSignal,
    timeout = 30_000,
  ): Promise<Response> {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "kestrel",
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    if (!response.ok)
      throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
    return response;
  }

  return {
    async latest(signal) {
      const body = (await (
        await get(`${base}/commits/master`, signal)
      ).json()) as { sha?: string; commit?: { committer?: { date?: string } } };
      const { sha, commit } = body;
      if (!sha || !commit?.committer?.date)
        throw new Error("unreadable commit answer");
      return { commit: sha, committedAt: commit.committer.date };
    },

    async download(ref, signal) {
      const tarball = await (
        await get(`${base}/tarball/${ref.commit}`, signal, 120_000)
      ).bytes();
      const out: TrashFiles = {};
      for (const [path, file] of await new Bun.Archive(tarball).files(
        "*/docs/json/**/*.json",
      )) {
        const name = wanted.exec(path)?.[1];
        if (!name) continue;
        if (file.size > maxFile)
          throw new Error(`${path} is larger than ${maxFile} bytes`);
        out[name] = await file.text();
      }
      return out;
    },

    async commits(from, to, signal) {
      const query = new URLSearchParams({
        sha: to,
        path: "docs/json",
        per_page: "100",
        ...(from.committedAt && { since: from.committedAt }),
      });
      const list = (await (
        await get(`${base}/commits?${query}`, signal, 15_000)
      ).json()) as { sha: string; commit: { message: string } }[];
      const end = list.findIndex((c) => c.sha === from.commit);
      return list.slice(0, end < 0 ? list.length : end).map((c) => ({
        sha: c.sha,
        message: c.commit.message.split("\n")[0]!.trim(),
      }));
    },
  };
}
