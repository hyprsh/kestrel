// request_router.v1: a Silo Request becomes a Kestrel Request, and its status
// and download progress come back. Silo's 1080p tier is Kestrel's HD Version
// and its 2160p tier the UHD one, or the HD one where Kestrel has UHD off. Every call carries its connection, so the
// plugin keeps no state and no credentials.
import { create } from "@bufbuild/protobuf";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { ServiceImpl } from "@connectrpc/connect";
import {
  getVersionDefaults,
  listProfiles,
} from "../../server/src/api/contract/profiles.ts";
import {
  createRequest,
  listRequests,
} from "../../server/src/api/contract/requests.ts";
import type { Body, Reply } from "../../server/src/api/contract/route.ts";
import { rootFolders } from "../../server/src/api/contract/settings.ts";
import {
  DownloadProgressSchema,
  FulfillmentTargetSchema,
  RequestStatusWordingSchema,
  TargetStatusSchema,
  type ConfigOption,
  type RequestDescriptor,
  type RequestRouter,
  type RouterConnection,
  type TargetRef,
  type TargetStatus,
} from "./gen/silo/plugin/v1/request_router_pb.ts";
import {
  checkSystem,
  chunks,
  Kestrel,
  KestrelError,
  positiveInt,
  testConnection,
} from "./kestrel.ts";

type Request = Reply<typeof createRequest>;
type Resolution = "hd" | "uhd";
type Tier = "1080p" | "2160p";

const resolutionOf: Record<Tier, Resolution> = {
  "1080p": "hd",
  "2160p": "uhd",
};

const isTier = (id: string): id is Tier => Object.hasOwn(resolutionOf, id);

/**
 * The value of the "Kestrel default" entry in each dropdown. Silo's admin UI
 * crashes on an option whose value is empty. No Profile key or absolute Root
 * folder can be it.
 */
const defaultOption = "default";

/** A config value of the connection; "" means Kestrel's default. */
function setting(connection: RouterConnection, key: string): string {
  const value = connection.config?.[key];
  return typeof value === "string" && value !== defaultOption ? value : "";
}

/**
 * Makes a repeated Fulfill land on the same Kestrel Request: the descriptor has
 * no Silo request id, so it is the requester, the Title, the seasons, the
 * resolutions asked for and the Root folder, so a route that now files the
 * Title elsewhere is a new Kestrel Request. Watch-ahead is left out on purpose:
 * a retry after the setting changed must land on the same Request.
 */
function idempotencyKey(
  d: RequestDescriptor,
  resolutions: { resolution: Resolution; profile_key?: string | null }[],
  rootFolder: string,
): string {
  const { tmdb, tvdb, imdb } = d.externalIds;
  const title = tmdb
    ? `tmdb:${tmdb}`
    : tvdb
      ? `tvdb:${tvdb}`
      : `imdb:${imdb ?? ""}`;
  const seasons = d.seasons.toSorted((a, b) => a - b).join(" ");
  const names = resolutions
    .map((r) =>
      r.profile_key ? `${r.resolution}=${r.profile_key}` : r.resolution,
    )
    .toSorted()
    .join(",");
  const key = `u${d.requesterUserId}/${d.mediaType}/${title}/s[${seasons}]/${names}`;
  return rootFolder ? `${key}/r:${rootFolder}` : key;
}

function requestBody(
  connection: RouterConnection,
  d: RequestDescriptor,
  tiers: Tier[],
  uhdOff: boolean,
): Body<typeof createRequest> {
  // 1080p first: where both tiers fall on HD, its Profile is the one sent.
  const byResolution = new Map<Resolution, string>();
  for (const tier of tiers.toSorted()) {
    const resolution = tier === "2160p" && uhdOff ? "hd" : resolutionOf[tier];
    if (!byResolution.has(resolution))
      byResolution.set(resolution, setting(connection, `${tier}_profile`));
  }
  const resolutions = [...byResolution].map(([resolution, profile]) => ({
    resolution,
    ...(profile && { profile_key: profile }),
  }));
  const rootFolder = setting(connection, "root_folder");
  const series = d.mediaType === "series";
  const watchAhead = setting(connection, "watch_ahead");
  const id = String(d.requesterUserId);
  return {
    source: "silo",
    source_request_id: idempotencyKey(d, resolutions, rootFolder),
    requester: { id, name: d.requesterUsername || `Silo user ${id}` },
    title: {
      kind: series ? "series" : "movie",
      tmdb_id: positiveInt(d.externalIds.tmdb),
      tvdb_id: positiveInt(d.externalIds.tvdb),
      imdb_id: d.externalIds.imdb || undefined,
    },
    resolutions,
    ...(rootFolder && { root_folder: rootFolder }),
    ...(series && d.seasons.length > 0 && { seasons: d.seasons }),
    // Only for a whole Series, and only when the connection chose on or off.
    ...(series &&
      d.seasons.length === 0 &&
      (watchAhead === "on" || watchAhead === "off") && {
        watch_ahead: watchAhead === "on",
      }),
  };
}

function rejection(reason: Request["reject_reason"]): string {
  switch (reason) {
    case "not_on_tvdb":
      return "Kestrel could not find this Series on TheTVDB";
    case "unknown_title":
      return "Kestrel does not know this Title";
    case "no_enabled_profile":
      return "Kestrel has no enabled Profile for this tier";
    case null:
      return "Kestrel rejected the Request";
    default:
      return `Kestrel rejected the Request: ${reason}`;
  }
}

const phases: Record<string, string> = {
  queued: "queued",
  downloading: "downloading",
  paused: "paused",
  importing: "importing",
  post_processing: "importing",
};

/** Where one tier of a Request stands. An unknown tier reads as 1080p. */
function statusOf(
  request: Request,
  quality: string,
  connectionId: string,
): TargetStatus {
  const out = create(TargetStatusSchema, { quality, connectionId });
  if (request.outcome === "rejected") {
    out.status = "failed";
    out.message = rejection(request.reject_reason);
    return out;
  }
  const resolution = isTier(quality) ? resolutionOf[quality] : "hd";
  const find = (wanted: Resolution) =>
    request.resolutions.find((r) => r.resolution === wanted);
  // A 2160p Request made while UHD was off asked for HD only.
  const version =
    find(resolution) ?? (resolution === "uhd" ? find("hd") : undefined);
  if (!version) {
    out.status = "failed";
    out.message = `Kestrel has no ${quality} Version for this Request`;
    return out;
  }
  out.status = version.status;
  out.externalStatus = version.status_label;
  if (
    version.stalled &&
    (version.status === "queued" || version.status === "downloading")
  ) {
    // A stalled download or Import: the cause stays in Kestrel for the admin.
    out.wording = create(RequestStatusWordingSchema, {
      label: "Taking longer than usual",
    });
  }
  if (version.status === "failed") {
    out.message = "The Version was removed from Kestrel";
  } else if (
    version.status === "queued" &&
    version.status_label === "Not out yet"
  ) {
    out.wording = create(RequestStatusWordingSchema, {
      label: "Not out yet",
      detail: "Kestrel adds it once it is out.",
    });
  } else if (version.status === "downloading" && version.download) {
    const { phase, bytes_total, bytes_left, eta } = version.download;
    const total = Math.max(bytes_total, 0);
    out.progress = create(DownloadProgressSchema, {
      phase: phases[phase] ?? "downloading",
      bytesTotal: BigInt(total),
      bytesLeft: BigInt(Math.min(Math.max(bytes_left, 0), total)),
      downloads: 1,
      ...(eta !== null && {
        estimatedCompletion: timestampFromDate(
          new Date(Date.now() + eta * 1000),
        ),
      }),
    });
  }
  return out;
}

export const requestRouter: ServiceImpl<typeof RequestRouter> = {
  /** One Kestrel Request for the asked tiers, answered with a Target per tier. */
  async fulfill({ connections, request: d, qualities }, { signal }) {
    const connection = connections[0];
    if (!connection) return { message: "no Kestrel connection is configured" };
    const kestrel = new Kestrel(connection, signal);
    if (!d) throw new Error("no Request was given");

    const asked = new Set<Tier>();
    const skipped = [];
    for (const q of qualities) {
      const tier = q.is4k ? "2160p" : q.id;
      if (isTier(tier)) asked.add(tier);
      else
        skipped.push(
          create(FulfillmentTargetSchema, {
            quality: q.id,
            connectionId: connection.id,
            status: "failed",
            message: `Kestrel has no Version for the ${q.id} tier`,
          }),
        );
    }
    if (qualities.length === 0) asked.add("1080p");
    if (asked.size === 0)
      return { targets: skipped, message: "no tier Kestrel can serve" };

    // With no UHD Profile named or given to new Titles, 2160p asks for HD.
    let uhdOff = false;
    if (asked.has("2160p") && !setting(connection, "2160p_profile")) {
      const { data } = await kestrel.call(getVersionDefaults);
      uhdOff = data[d.mediaType === "series" ? "series" : "movie"].uhd === null;
    }

    let request: Request;
    try {
      request = (
        await kestrel.call(createRequest, {
          body: requestBody(connection, d, [...asked], uhdOff),
        })
      ).data;
    } catch (error) {
      if (error instanceof KestrelError && error.status === 422)
        return { message: `Kestrel refused the Request: ${error.detail}` };
      throw error;
    }

    const targets = [...asked].map((tier) => {
      const s = statusOf(request, tier, connection.id);
      return create(FulfillmentTargetSchema, {
        quality: tier,
        connectionId: connection.id,
        externalId: String(request.id),
        externalStatus: s.externalStatus,
        status: s.status,
        message: s.message,
        wording: s.wording,
      });
    });
    return { targets: [...skipped, ...targets] };
  },

  /** Reads the Kestrel Requests behind the Targets in bulk. */
  async checkStatus({ connections, targets }, { signal }) {
    const statuses: TargetStatus[] = [];
    const byConnection = Map.groupBy(targets, (t: TargetRef) => t.connectionId);
    for (const [id, refs] of byConnection) {
      const connection = connections.find((c) => c.id === id);
      if (!connection) throw new Error(`connection "${id}" was not passed`);
      const kestrel = new Kestrel(connection, signal);
      const ids = new Set(refs.flatMap((t) => positiveInt(t.externalId) ?? []));
      const requests = new Map<number, Request>();
      // The API names at most 100 at a time.
      for (const some of chunks([...ids], 100)) {
        const { data } = await kestrel.call(listRequests, {
          query: { id: some, limit: some.length },
        });
        for (const r of data.items) requests.set(r.id, r);
      }
      for (const ref of refs) {
        const request = requests.get(Number(ref.externalId));
        statuses.push(
          request
            ? statusOf(request, ref.quality, id)
            : create(TargetStatusSchema, {
                quality: ref.quality,
                connectionId: id,
                status: "failed",
                message: "Kestrel no longer has this Request",
              }),
        );
      }
    }
    return { statuses };
  },

  /**
   * The Profile and Root folder dropdowns. Silo lists these without a Test
   * connection too, so the API version is compared here as well, and errors
   * pass through for Silo's options probe.
   */
  async listConfigOptions({ connection }, { signal }) {
    const kestrel = new Kestrel(connection, signal);
    await checkSystem(kestrel);
    const [{ data: profiles }, { data: defaults }, { data: roots }] =
      await Promise.all([
        kestrel.call(listProfiles),
        kestrel.call(getVersionDefaults),
        kestrel.call(rootFolders.get),
      ]);

    const option = (value: string, label: string) =>
      ({ value, label }) as ConfigOption;
    const name = (key: string | null) =>
      key === null
        ? "none"
        : (profiles.items.find((p) => p.key === key)?.name ?? key);
    // The first option, the preselected one, names what each kind gets.
    const profileOptions = (resolution: Resolution) => {
      const movies = name(defaults.movie[resolution]);
      const series = name(defaults.series[resolution]);
      const label =
        movies === series
          ? `Kestrel default (${movies})`
          : `Kestrel default (Movies ${movies}, Series ${series})`;
      return {
        options: [
          option(defaultOption, label),
          ...profiles.items
            .filter((p) => p.enabled && p.resolution === resolution)
            .map((p) => option(p.key, p.name)),
        ],
      };
    };
    return {
      optionsByField: {
        "1080p_profile": profileOptions("hd"),
        "2160p_profile": profileOptions("uhd"),
        // Both kinds' folders: one of the wrong kind is Kestrel's 422,
        // surfaced as the Request's failure.
        root_folder: {
          options: [
            option(defaultOption, "Kestrel default"),
            ...[...new Set([...roots.movies, ...roots.series])].map((p) =>
              option(p, p),
            ),
          ],
        },
      },
    };
  },

  testConnection: ({ connection }, { signal }) =>
    testConnection(connection, signal),

  // Nothing in the connection's config can be wrong: the dropdowns come from
  // Kestrel, and a Profile gone since is Kestrel's refusal of the Request.
  validate: () => ({}),
};
