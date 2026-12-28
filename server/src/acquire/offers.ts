// Original Offers: Releases with only the Original Language, held back by a Profile that offers them, kept for a person
// to accept or dismiss. An Offer lasts while its units are Wanted with no active Grab.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Resolution, Profiles } from "../profiles/service.ts";
import type { ParsedRelease } from "../release/types.ts";
import { decide, type Input, type ScoredVerdict } from "./decide.ts";
import { ReleaseGone, type Send } from "./grab.ts";
import type { Entry } from "./releases.ts";
import { Rejected } from "./search.ts";
import type { Subject } from "./subject.ts";

/**
 * What would be grabbed for each Version if the Releases whose one rejection is `original_only` were acceptable, limited
 * to the units nothing else fills. A fitting file is never offered against, and an unlisted episode never offered.
 */
export function originalOffers(input: Input) {
  const planned = new Set(
    decide(input).flatMap((p) =>
      p.covers.map((r) => `${p.resolution}:${r.season}:${r.episode}`),
    ),
  );
  const versions = input.versions.flatMap((v) => {
    const units = v.units.filter(
      (u) =>
        !u.unlisted &&
        !u.held?.fits &&
        !planned.has(`${v.resolution}:${u.season}:${u.episode}`),
    );
    return units.length ? [{ resolution: v.resolution, units }] : [];
  });
  const candidates = input.candidates.flatMap((c) => {
    const verdicts = Object.fromEntries(
      Object.entries(c.verdicts)
        .filter(
          ([, v]) =>
            v.rejections.length === 1 && v.rejections[0] === "original_only",
        )
        .map(([resolution, v]) => [
          resolution,
          { ...v, accepted: true, rejections: [] },
        ]),
    );
    return Object.keys(verdicts).length ? [{ ...c, verdicts }] : [];
  });
  return versions.length && candidates.length
    ? decide({ versions, candidates, seasonsFinished: input.seasonsFinished })
    : [];
}

interface Row {
  id: number;
  version_id: number;
  episode_id: number | null;
  release_guid: string;
  release_name: string;
  indexer_id: number | null;
  indexer_name: string;
  download_url: string;
  size: number;
  published_at: number;
  score: number;
  parsed: string;
  verdict: string;
  pack: number;
  dismissed: number;
  found_at: number;
}

interface Live extends Row {
  title_id: number;
  title: string;
  kind: "movie" | "series";
  poster_path: string | null;
  resolution: Resolution;
  profile_key: string;
  season: number | null;
  number: number | null;
}

export interface OfferDeps {
  store: Store;
  history: History;
  profiles: Profiles;
  subjectOf: (titleId: number) => Subject | null;
  send: Send;
  blocked: (release: Entry["release"]) => boolean;
  now: () => number;
}

export function createOffers({
  store: { db },
  history,
  profiles,
  subjectOf,
  send,
  blocked,
  now,
}: OfferDeps) {
  const current = db.query<Row, [number, number | null]>(
    "SELECT * FROM original_offers WHERE version_id = ? AND episode_id IS ?",
  );
  const drop = db.query("DELETE FROM original_offers WHERE id = ?");

  /** Keeps the best Release offered per Version and unit, and drops the offers for units that now hold a fitting file. */
  function note(subject: Subject, input: Input, entries: Entry[]): void {
    const episodeId = (r: { season: number; episode: number }) =>
      subject.title.kind === "movie"
        ? null
        : (subject.episodes.find(
            (e) => e.season === r.season && e.number === r.episode,
          )?.id ?? null);
    const versionId = (resolution: Resolution) =>
      subject.versions.find((v) => v.resolution === resolution)!.id;
    const added = new Map<number, string>();
    db.transaction(() => {
      for (const v of input.versions) {
        for (const unit of v.units) {
          if (!unit.held?.fits) continue;
          const row = current.get(versionId(v.resolution), episodeId(unit));
          if (row) drop.run(row.id);
        }
      }
      for (const plan of originalOffers(input)) {
        const entry = entries.find(
          (e) =>
            e.release.guid === plan.candidate.guid &&
            e.release.indexerId === plan.candidate.indexerId,
        )!;
        const release = entry.release;
        const verdict = entry.candidate.verdicts[plan.resolution]!;
        const id = versionId(plan.resolution);
        for (const ref of plan.covers) {
          const row = current.get(id, episodeId(ref));
          // The same Release, or as good a one, is already offered.
          if (
            row &&
            ((row.indexer_id === release.indexerId &&
              row.release_guid === release.guid) ||
              row.score >= verdict.score)
          )
            continue;
          if (row) drop.run(row.id);
          db.query(
            `INSERT INTO original_offers (version_id, episode_id, release_guid, release_name, indexer_id, indexer_name, download_url, size, published_at, score, parsed, verdict, pack, found_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            id,
            episodeId(ref),
            release.guid,
            release.title,
            release.indexerId,
            release.indexerName,
            release.downloadUrl,
            release.size,
            release.publishDate,
            verdict.score,
            JSON.stringify(entry.candidate.parsed),
            JSON.stringify(verdict),
            plan.pack ? 1 : 0,
            now(),
          );
          added.set(id, release.title);
        }
      }
    })();
    for (const [versionId, name] of added) {
      history.record({
        kind: "original_offered",
        titleId: subject.title.id,
        versionId,
        message: `${name} has the Original Language only: accept or dismiss it in Needs attention`,
        reason:
          "offered: it has the Original Language only, which the Version's Profile does not accept on its own",
      });
    }
  }

  /** The offers that still stand: of Versions whose Profile offers, for units still Wanted with no active Grab. */
  function standing(titleId?: number): Live[] {
    const rows = db
      .query<Live, [number | null]>(
        `SELECT o.*, t.id AS title_id, t.title, t.kind, t.poster_path, v.resolution, v.profile_key, e.season, e.number FROM original_offers o
         JOIN versions v ON v.id = o.version_id JOIN titles t ON t.id = v.title_id LEFT JOIN episodes e ON e.id = o.episode_id
         WHERE (?1 IS NULL OR t.id = ?1)
           AND NOT EXISTS (SELECT 1 FROM grabs g LEFT JOIN grab_episodes ge ON ge.grab_id = g.id
             WHERE g.version_id = v.id AND g.state NOT IN ('imported', 'failed') AND (o.episode_id IS NULL OR ge.episode_id = o.episode_id))`,
      )
      .all(titleId ?? null);
    const offering = new Set(
      profiles
        .list()
        .filter(
          (p) =>
            p.languageRule !== "original" && p.originalLanguage === "offer",
        )
        .map((p) => p.key),
    );
    const subjects = new Map<number, Subject | null>();
    return rows.filter((r) => {
      if (!offering.has(r.profile_key)) return false;
      const subject =
        subjects.get(r.title_id) ??
        subjects.set(r.title_id, subjectOf(r.title_id)).get(r.title_id)!;
      const state =
        r.kind === "movie"
          ? subject!.versions.find((v) => v.id === r.version_id)!.state
          : subject!.episodes.find((e) => e.id === r.episode_id)?.cells[
              r.resolution
            ]?.state;
      return state === "wanted";
    });
  }

  /** One Offer per Version, newest first. While any unit of one is not dismissed, it holds those units alone. */
  function list(titleId?: number) {
    return [...Map.groupBy(standing(titleId), (r) => r.version_id)]
      .map(([versionId, all]) => {
        const open = all.filter((r) => !r.dismissed);
        const rows = open.length ? open : all;
        const releases = [
          ...Map.groupBy(
            rows,
            (r) => `${r.indexer_id} ${r.release_guid}`,
          ).values(),
        ]
          .map((own) => ({
            row: own[0]!,
            rows: own.map((r) => r.id),
            season: own[0]!.season,
            episodes: own
              .flatMap((r) =>
                r.number === null
                  ? []
                  : [{ id: r.episode_id!, number: r.number }],
              )
              .sort((a, b) => a.number - b.number),
          }))
          .sort(
            (a, b) =>
              b.row.score - a.row.score ||
              (a.season ?? 0) - (b.season ?? 0) ||
              (a.episodes[0]?.number ?? 0) - (b.episodes[0]?.number ?? 0),
          );
        const { title_id, title, poster_path, resolution, profile_key } =
          rows[0]!;
        return {
          versionId,
          titleId: title_id,
          title,
          hasPoster: !!poster_path,
          resolution,
          profileKey: profile_key,
          dismissed: !open.length,
          foundAt: Math.max(...rows.map((r) => r.found_at)),
          releases,
        };
      })
      .sort((a, b) => b.foundAt - a.foundAt);
  }

  const offerOf = (versionId: number) =>
    list().find((o) => o.versionId === versionId);

  /**
   * Grabs every Release of the Version's Offer, as "Grab anyway" would. A Release that is grabbed, gone or blocklisted
   * leaves the offer; one that fails for another reason stays. Null when the Version has no Offer.
   */
  async function accept(
    versionId: number,
  ): Promise<{ grabbed: number[]; failed: number } | null> {
    const offer = offerOf(versionId);
    if (!offer) return null;
    const grabbed: number[] = [];
    const errors: unknown[] = [];
    for (const { row, rows, episodes } of offer.releases) {
      const release: Entry["release"] = {
        guid: row.release_guid,
        title: row.release_name,
        downloadUrl: row.download_url,
        infoUrl: "",
        publishDate: row.published_at,
        size: row.size,
        categories: [],
        imdbId: "",
        tmdbId: 0,
        tvdbId: 0,
        season: "",
        episode: "",
        languages: [],
        grabs: 0,
        scene: false,
        nuked: false,
        password: 0,
        files: 0,
        group: "",
        indexerId: row.indexer_id ?? 0,
        indexerName: row.indexer_name,
        indexerPriority: 0,
        media: null,
        byId: true,
      };
      try {
        if (!blocked(release)) {
          const subject = subjectOf(offer.titleId)!;
          const p = JSON.parse(row.parsed) as ParsedRelease;
          const entry: Entry = {
            id: crypto.randomUUID(),
            titleId: offer.titleId,
            at: now(),
            release,
            candidate: {
              guid: release.guid,
              indexerId: release.indexerId,
              parsed: p,
              classKnown: true,
              verdicts: {
                [offer.resolution]: JSON.parse(row.verdict) as ScoredVerdict,
              },
              publishedAt: release.publishDate,
              size: release.size,
              indexerPriority: 0,
            },
          };
          const version = subject.versions.find((v) => v.id === versionId)!;
          const ids = episodes.map((e) => e.id);
          const upgrade =
            subject.title.kind === "movie"
              ? !!version.file
              : subject.episodes.some(
                  (e) => ids.includes(e.id) && e.cells[offer.resolution]?.file,
                );
          const sent = await send({
            subject,
            resolution: offer.resolution,
            entry,
            episodes: ids,
            upgrade,
            overridden: true,
            by: "by_hand",
          });
          grabbed.push(sent!.id);
        } else errors.push(new Rejected(["blocklisted"]));
        for (const id of rows) drop.run(id);
      } catch (error) {
        errors.push(error);
        if (error instanceof ReleaseGone) for (const id of rows) drop.run(id);
      }
    }
    if (!grabbed.length && errors.length) throw errors[0];
    return { grabbed, failed: errors.length };
  }

  /** Each unit shown stays dismissed until a higher-scoring Release is offered for it. */
  function dismiss(versionId: number): boolean {
    const offer = offerOf(versionId);
    if (!offer) return false;
    for (const { rows } of offer.releases)
      for (const id of rows)
        db.query("UPDATE original_offers SET dismissed = 1 WHERE id = ?").run(
          id,
        );
    return true;
  }

  return { note, list, accept, dismiss };
}

export type Offers = ReturnType<typeof createOffers>;
