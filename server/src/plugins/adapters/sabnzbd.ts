/** SABnzbd. Its API: https://sabnzbd.org/wiki/configuration/5.1/api */
import type { DownloadClient, Item } from "../download-client.ts";
import { baseUrl, redact, send } from "../http.ts";
import { type Connection, PluginError, textOf } from "../plugin.ts";
import { removeFolder } from "./sabnzbd-folder.ts";

// SABnzbd's "default" priority, so Kestrel never jumps or stalls the user's own queue.
const priority = "-100";
// Kestrel polls the jobs it created, which are recent.
const historyLimit = "200";
const encryptedPrefix = "ENCRYPTED / ";
const diskFault = /write error|disk is full|disk full|no space left/i;

async function call<T>(
  conn: Connection,
  params: Record<string, string>,
  signal?: AbortSignal,
  body?: FormData,
): Promise<T> {
  const base = baseUrl(conn);
  const key = textOf(conn, "api_key");
  const query = new URLSearchParams({ ...params, output: "json", apikey: key });
  const answer = await send({
    url: `${base}/api?${query}`,
    init: body ? { method: "POST", body } : {},
    signal,
    name: "SABnzbd",
    maxBytes: 32 << 20,
  });
  const text = answer.text();
  // SABnzbd checks the hostname before the key, and answers 403 for both.
  if (answer.status === 403 && text.includes("Hostname verification failed")) {
    throw new PluginError(
      "unavailable",
      `SABnzbd refused the hostname "${new URL(base).hostname}": add it to host_whitelist in SABnzbd's Config > Special, or use its IP address in the URL`,
    );
  }
  if (answer.status === 401 || answer.status === 403)
    throw new PluginError("auth", "SABnzbd rejected the API key");
  if (answer.status !== 200)
    throw new PluginError(
      "unavailable",
      `SABnzbd answered HTTP ${answer.status}`,
    );

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Not JSON: judged below.
  }
  // Its two failure shapes: {"status": false, "error": "..."} and a plain "error: ..." text.
  const object =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  const plain = /^\s*error:(.*)/is.exec(text)?.[1]?.trim();
  const failure =
    plain ??
    (object?.status === false && typeof object.error === "string"
      ? object.error
      : "");
  if (failure) {
    if (failure.toLowerCase().includes("api key"))
      throw new PluginError("auth", "SABnzbd rejected the API key");
    throw new PluginError("unavailable", `SABnzbd: ${redact(failure, key)}`);
  }
  if (!object)
    throw new PluginError(
      "unavailable",
      "SABnzbd answered something that is not its API (is the URL right?)",
    );
  return object as T;
}

interface Config {
  config?: {
    categories?: { name?: string }[];
    misc?: { complete_dir?: string };
  };
}
interface QueueSlot {
  nzo_id: string;
  filename: string;
  cat: string;
  status: string;
  mb: string;
  mbleft: string;
  timeleft: string;
}
interface HistorySlot {
  nzo_id: string;
  name: string;
  category: string;
  status: string;
  fail_message?: string;
  storage?: string;
  bytes?: number;
}
interface Queue {
  queue?: {
    slots?: QueueSlot[];
    kbpersec?: string;
    diskspace1?: string;
    diskspace1_norm?: string;
  };
}
interface History {
  history?: { slots?: HistorySlot[] };
}

const getConfig = (conn: Connection, signal?: AbortSignal) =>
  call<Config>(conn, { mode: "get_config" }, signal);

async function categories(
  conn: Connection,
  signal?: AbortSignal,
): Promise<string[]> {
  const { config } = await getConfig(conn, signal);
  return (config?.categories ?? []).flatMap((c) => (c.name ? [c.name] : []));
}

const version = async (conn: Connection, signal?: AbortSignal) =>
  (await call<{ version?: string }>(conn, { mode: "version" }, signal))
    .version ?? "";

/** A figure such as "1,234.5"; null when it is not one. */
function figure(text: string | undefined): number | null {
  const clean = String(text ?? "")
    .replaceAll(",", "")
    .trim();
  const n = clean ? Number(clean) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const units: Record<string, number> = {
  B: 1,
  K: 2 ** 10,
  M: 2 ** 20,
  G: 2 ** 30,
  T: 2 ** 40,
  P: 2 ** 50,
};

// diskspace1_norm carries a unit ("1.5 T"); diskspace1 is a bare figure in GB.
function freeBytes(
  norm: string | undefined,
  gb: string | undefined,
): number | null {
  const [amount, unit, more] = (norm ?? "").trim().split(/\s+/);
  const n = more === undefined ? figure(amount) : null;
  const factor = units[(unit ?? "").toUpperCase().replace(/I?B$/, "")];
  if (n !== null && factor) return Math.trunc(n * factor);
  const fallback = figure(gb);
  return fallback === null ? null : Math.trunc(fallback * 2 ** 30);
}

const kbToBytes = (kb: string | undefined) =>
  Math.trunc((figure(kb) ?? 0) * 1024);
const mbToBytes = (mb: string | undefined) =>
  Math.trunc((figure(mb) ?? 0) * 1024 * 1024);

/** H:MM:SS, where hours may exceed 24; 0 when unreadable. */
function timeLeftMs(text: string | undefined): number {
  const parts = /^(\d+):(\d+):(\d+)$/.exec(text ?? "");
  return parts
    ? ((Number(parts[1]) * 60 + Number(parts[2])) * 60 + Number(parts[3])) *
        1000
    : 0;
}

function queued(slot: QueueSlot): Item {
  const encrypted = slot.filename.startsWith(encryptedPrefix);
  return {
    clientId: slot.nzo_id,
    name: encrypted
      ? slot.filename.slice(encryptedPrefix.length)
      : slot.filename,
    category: slot.cat,
    phase: encrypted
      ? "failed"
      : slot.status === "Paused"
        ? "paused"
        : ["Queued", "Grabbing", "Propagating"].includes(slot.status)
          ? "queued"
          : "downloading",
    failure: encrypted ? "encrypted" : null,
    bytesTotal: mbToBytes(slot.mb),
    bytesLeft: mbToBytes(slot.mbleft),
    etaMs: timeLeftMs(slot.timeleft),
    bytesPerSecond: 0,
    outputPath: "",
    canRemove: encrypted,
    message: encrypted ? "encrypted" : "",
  };
}

function finished(slot: HistorySlot): Item {
  const message = slot.fail_message ?? "";
  const item: Item = {
    clientId: slot.nzo_id,
    name: slot.name,
    category: slot.category,
    phase: "post_processing", // Queued, QuickCheck, Verifying, Repairing, Extracting, Moving, Running
    failure: null,
    bytesTotal: slot.bytes ?? 0,
    bytesLeft: 0,
    etaMs: 0,
    bytesPerSecond: 0,
    outputPath: "",
    canRemove: false,
    message,
  };
  if (slot.status === "Completed")
    return {
      ...item,
      phase: "completed",
      outputPath: slot.storage ?? "",
      canRemove: true,
    };
  if (slot.status !== "Failed") return item;
  const failure = diskFault.test(message)
    ? "other"
    : message.toLowerCase().includes("encryption detected")
      ? "encrypted"
      : "failed";
  return {
    ...item,
    phase: "failed",
    failure,
    canRemove: true,
    bytesLeft: item.bytesTotal,
  };
}

/** The job's file name from the release title: SABnzbd names the job after it. */
function nzbFilename(title: string): string {
  // oxlint-disable-next-line no-control-regex
  const safe = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ");
  const name = safe
    .split(/\s+/)
    .filter(Boolean)
    .join(" ")
    .replace(/\.nzb$/, "");
  return `${name || "release"}.nzb`;
}

// The storage folder of a completed job; "" for any other (a failed one is cleaned by del_files).
async function completedStorage(
  conn: Connection,
  clientId: string,
  signal?: AbortSignal,
): Promise<string> {
  const { history } = await call<History>(
    conn,
    { mode: "history", start: "0", limit: historyLimit, nzo_ids: clientId },
    signal,
  );
  return (
    history?.slots?.find(
      (s) => s.nzo_id === clientId && s.status === "Completed",
    )?.storage ?? ""
  );
}

export const sabnzbd: DownloadClient = {
  manifest: {
    id: "sabnzbd",
    name: "SABnzbd",
    contract: "download_client.v1",
    version: "1",
    capabilities: { protocols: ["usenet"] },
    fields: [
      {
        key: "url",
        label: "URL",
        type: "url",
        required: true,
        help: "Where Kestrel reaches SABnzbd, e.g. http://sabnzbd:8080. Add its URL base if it has one.",
      },
      {
        key: "api_key",
        label: "API key",
        type: "secret",
        required: true,
        help: "SABnzbd's full API key (Config, General), not the NZB key.",
      },
      {
        key: "movie_category",
        label: "Movie category",
        type: "text",
        default: "movies",
        live: true,
        help: "The SABnzbd category Movie downloads go to.",
      },
      {
        key: "tv_category",
        label: "Series category",
        type: "text",
        default: "tv",
        live: true,
        help: "The SABnzbd category Series downloads go to.",
      },
      {
        key: "music_category",
        label: "Music category",
        type: "text",
        default: "music",
        live: true,
        help: "The SABnzbd category albums go to. Used only while a Music Root folder is set.",
      },
    ],
  },

  async test(conn, signal) {
    // `version` needs no key, so it only proves SABnzbd is there; get_config proves the key.
    const found = await version(conn, signal);
    await categories(conn, signal);
    return found
      ? { message: `SABnzbd ${found}`, version: found }
      : { message: "SABnzbd" };
  },

  async listOptions(conn, field, signal) {
    if (!["movie_category", "tv_category", "music_category"].includes(field))
      throw new PluginError("invalid", `no live options for "${field}"`);
    return (await categories(conn, signal)).map((name) => ({
      value: name,
      label: name,
    }));
  },

  async status(conn, signal) {
    const found = await version(conn, signal);
    const { queue } = await call<Queue>(
      conn,
      { mode: "queue", start: "0", limit: "0" },
      signal,
    );
    const slots = queue?.slots ?? [];
    const downloading = slots.filter((s) => s.status === "Downloading").length;
    return {
      version: found,
      downloading,
      queued: slots.length - downloading,
      freeBytes: freeBytes(queue?.diskspace1_norm, queue?.diskspace1),
      bytesPerSecond: kbToBytes(queue?.kbpersec),
    };
  },

  async add(conn, { nzb, filename, category }, signal) {
    if (!nzb.length) throw new PluginError("invalid", "empty NZB");
    const body = new FormData();
    body.append("name", new Blob([new Uint8Array(nzb)]), nzbFilename(filename));
    const out = await call<{ status?: boolean; nzo_ids?: string[] }>(
      conn,
      { mode: "addfile", priority, ...(category && { cat: category }) },
      signal,
      body,
    );
    const id = out.status ? out.nzo_ids?.[0] : undefined;
    if (!id) throw new PluginError("invalid", "SABnzbd did not accept the NZB");
    return id;
  },

  async list(conn, category, signal) {
    const filter = { start: "0", ...(category && { category }) };
    const { queue } = await call<Queue>(
      conn,
      { mode: "queue", ...filter, limit: "0" },
      signal,
    );
    const { history } = await call<History>(
      conn,
      { mode: "history", ...filter, limit: historyLimit },
      signal,
    );
    const items = (queue?.slots ?? []).map(queued);
    // SABnzbd downloads one job at a time, the first Downloading one, so the queue's speed is that job's. It is read
    // before the category filter drops the other categories' slots.
    const current = items.find((i) => i.phase === "downloading");
    if (current) current.bytesPerSecond = kbToBytes(queue?.kbpersec);
    return [...items, ...(history?.slots ?? []).map(finished)].filter(
      (i) => !category || i.category === category,
    );
  },

  // SABnzbd's del_files only deletes a failed job's files, so a completed job's folder is read from its history slot
  // and deleted here when removeFolder shows it is safe.
  async remove(conn, clientId, deleteData, signal) {
    let stored = "";
    // A job lives in the queue or in history; SABnzbd answers success for an id it does not know, so deleting from
    // both is idempotent.
    for (const mode of ["queue", "history"]) {
      if (mode === "history" && deleteData)
        stored = await completedStorage(conn, clientId, signal);
      await call(
        conn,
        {
          mode,
          name: "delete",
          value: clientId,
          del_files: deleteData ? "1" : "0",
          ...(mode === "history" && { archive: "0" }),
        },
        signal,
      );
    }
    if (!stored) return null;
    const complete = await getConfig(conn, signal).then(
      (c) => c.config?.misc?.complete_dir ?? "",
      () => "",
    );
    const reason = await removeFolder(stored, complete, conn.keep);
    return reason ? { path: stored, reason } : null;
  },
};
