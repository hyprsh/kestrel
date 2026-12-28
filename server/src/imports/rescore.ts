// Re-scores stored files after a Profile, the Primary Language or the TRaSH data changed, from the parse and probe
// stored at Import time: nothing is re-parsed, probed, renamed or searched. A file the Profile's hard rules no longer
// accept is marked a misfit, which makes its Version Wanted. It runs in one go, so nothing is decided on a mix of old
// and new Scores.
import { basename } from "node:path";
import type { TitleRecord, VersionRecord } from "../library/records.ts";
import type { Info } from "../probe/probe.ts";
import type { ParsedRelease } from "../release/types.ts";
import { atCutoff, type Profile, upgradesLimited } from "../scoring/profile.ts";
import type { Context } from "./context.ts";
import { fitOf, misfitWhy, score } from "./fit.ts";
import type { FileRecord, Rescored } from "./records.ts";

export interface RescoreSummary {
  up: number;
  down: number;
  /** The Titles a file of which became a misfit. */
  wanted: string[];
  /** How many files reached their Cutoff. */
  cutoff: number;
}

export function createRescorer(context: Context) {
  const { records, history } = context;

  /** The file's parse, probe and verdict under the Profile; null without the snapshots to judge by. */
  function judge(title: TitleRecord, profile: Profile, file: FileRecord) {
    if (!file.parsed_release || !file.probe) return null;
    const parsed = JSON.parse(file.parsed_release) as ParsedRelease;
    const info = JSON.parse(file.probe) as Info;
    return {
      parsed,
      info,
      verdict: score(title, profile, parsed, info, basename(file.path)).verdict,
    };
  }

  /** `why` says what changed, as the start of each Log entry's reason. */
  function rescore(
    versions: { title: TitleRecord; version: VersionRecord }[],
    why: string,
  ): RescoreSummary {
    const sum: RescoreSummary = { up: 0, down: 0, wanted: [], cutoff: 0 };
    const out: Rescored[] = [];
    const log: (() => void)[] = [];
    const trigger = context.trigger("rescore");
    const profiles = new Map<string, Profile | null>();
    for (const { title, version } of versions) {
      if (!profiles.has(version.profile_key))
        profiles.set(version.profile_key, context.profile(version.profile_key));
      const profile = profiles.get(version.profile_key);
      if (!profile) continue;
      for (const file of records.filesOfVersion(version.id)) {
        const judged = judge(title, profile, file);
        if (!judged) continue;
        const { parsed, info, verdict } = judged;
        const { misfit, original } = fitOf(
          profile,
          info,
          verdict,
          !!file.original_only,
        );
        out.push({ fileId: file.id, score: verdict.score, misfit, original });
        const at = {
          titleId: title.id,
          versionId: version.id,
          trigger,
          data: { file_id: file.id, path: file.path },
        };
        if (misfit && !file.misfit) {
          if (!sum.wanted.includes(title.title)) sum.wanted.push(title.title);
          const reason = `${why}: ${misfitWhy(profile, info, verdict, !!file.original_only)}`;
          log.push(() =>
            history.record({
              ...at,
              kind: "file_misfit",
              message: `Marked ${basename(file.path)} as a misfit`,
              reason,
            }),
          );
        }
        const quality = parsed.quality.quality.name;
        if (
          !misfit &&
          atCutoff(profile, parsed.kind, quality, verdict.score) &&
          (file.score === null ||
            !atCutoff(profile, parsed.kind, quality, file.score))
        )
          sum.cutoff++;
        if (file.score === verdict.score) continue;
        if (file.score !== null)
          sum[verdict.score > file.score ? "up" : "down"]++;
        log.push(() =>
          history.record({
            ...at,
            kind: "file_rescored",
            message: `Re-scored ${basename(file.path)} from ${file.score ?? "no Score"} to ${verdict.score}`,
            reason: why,
            data: {
              ...at.data,
              ...(file.score !== null && { from: file.score }),
              to: verdict.score,
            },
          }),
        );
      }
    }
    records.applyRescore(out);
    for (const entry of log) entry();
    return sum;
  }

  const versionsOfTitle = (titleId: number) => {
    const title = records.title(titleId);
    return title
      ? records.versionsOf(titleId).map((version) => ({ title, version }))
      : [];
  };
  const all = () => records.titleIds().flatMap(versionsOfTitle);

  return {
    version(titleId: number, versionId: number, why: string): RescoreSummary {
      return rescore(
        versionsOfTitle(titleId).filter((v) => v.version.id === versionId),
        why,
      );
    },
    profileKey: (key: string, why: string) =>
      rescore(
        all().filter((v) => v.version.profile_key === key),
        why,
      ),
    all: (why: string) => rescore(all(), why),

    /** The Custom Formats each file of a Title matches, by file id, as its Version's Profile scores it now. */
    formats(titleId: number) {
      const out = new Map<number, { name: string; score: number }[]>();
      for (const { title, version } of versionsOfTitle(titleId)) {
        const profile = context.profile(version.profile_key);
        if (!profile) continue;
        for (const file of records.filesOfVersion(version.id)) {
          const judged = judge(title, profile, file);
          if (judged)
            out.set(
              file.id,
              judged.verdict.matched.map(({ name, score }) => ({
                name,
                score,
              })),
            );
        }
      }
      return out;
    },

    /** How many fitting files each Profile holds below its Cutoff. */
    belowCutoff(): Map<string, number> {
      const out = new Map<string, number>();
      const profiles = new Map<string, Profile | null>();
      for (const { version } of all()) {
        const key = version.profile_key;
        if (!profiles.has(key)) profiles.set(key, context.profile(key));
        const profile = profiles.get(key);
        if (!profile) continue;
        for (const file of records.filesOfVersion(version.id)) {
          if (file.misfit || !file.parsed_release || file.score === null)
            continue;
          const { kind, quality } = JSON.parse(
            file.parsed_release,
          ) as ParsedRelease;
          if (
            upgradesLimited(profile, kind) &&
            !atCutoff(profile, kind, quality.quality.name, file.score)
          ) {
            out.set(key, (out.get(key) ?? 0) + 1);
          }
        }
      }
      return out;
    },
  };
}
