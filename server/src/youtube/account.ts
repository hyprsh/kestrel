// The cookies of a YouTube account, and the file yt-dlp reads them from. YouTube changes them as they are used and
// yt-dlp writes the changes into its file, so each run gets a file of its own and its changes are taken back.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { invalidFields } from "../api/problem.ts";
import type { Documents } from "../settings/documents.ts";

export const youtubeSettingsKey = "youtube";

/** `new` until YouTube accepted them once; `rejected` ones are deleted. */
export type CookieState = "none" | "new" | "accepted" | "rejected";

interface Stored {
  /** Which cookies these are: a run that began with others changes nothing. */
  id: string;
  cookies: string[];
  state: CookieState;
  /** When YouTube last accepted them. */
  accepted_at: number | null;
}

const nothing: Stored = {
  id: "",
  cookies: [],
  state: "none",
  accepted_at: null,
};

/** The most that is read of a pasted file, which may hold a whole browser's cookies, and the most that is kept of it. */
const maxFile = 1_000_000;
const maxKept = 64_000;

/** What yt-dlp takes for a login: LOGIN_INFO and one of these. */
const loginKeys = ["SAPISID", "__Secure-1PAPISID", "__Secure-3PAPISID"];

const keyOf = (cookie: string) => {
  const [domain, , path, , , name] = cookie.split("\t");
  return `${domain}\t${path}\t${name}`;
};
const nameOf = (cookie: string) => cookie.split("\t")[5]!;
const valueOf = (cookie: string) => cookie.split("\t")[6]!;

/** Takes the cookies' values out of a text, also as Python prints them, with each backslash doubled. */
const redactor = (cookies: string[]) => (text: string) =>
  cookies
    .map(valueOf)
    .filter((value) => value.length >= 6)
    .flatMap((value) => [value.replaceAll("\\", "\\\\"), value])
    .reduce((out, value) => out.replaceAll(value, "***"), text);

const signedIn = (cookies: string[]) => {
  const names = new Set(cookies.map(nameOf));
  return names.has("LOGIN_INFO") && loginKeys.some((name) => names.has(name));
};

/** The lines of a cookies.txt (Netscape's format) that are cookies, and of these YouTube's that have not expired. */
export function readCookies(text: string, now: number) {
  let any = false;
  const youtube = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^#HttpOnly_/, "");
    if (line.startsWith("#")) continue;
    const fields = line.split("\t");
    if (fields.length !== 7) continue;
    const [domain, sub, path, secure, expires, name, value] = fields as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (
      !/^(TRUE|FALSE)$/.test(sub) ||
      !/^(TRUE|FALSE)$/.test(secure) ||
      !/^\/[\x21-\x7e]*$/.test(path) ||
      !/^\d{1,15}(\.\d{1,9})?$/.test(expires) ||
      !/^[\x21-\x7e]+$/.test(name) ||
      !/^[\x20-\x7e]*$/.test(value)
    )
      continue;
    any = true;
    // Google's own cookies open the whole account, its mail too, and yt-dlp does not need them for YouTube.
    if (!/^(\.|([a-z0-9-]{1,63}\.){1,5})?youtube\.com$/i.test(domain)) continue;
    // 0 is a cookie without an end.
    if (Number(expires) && Number(expires) * 1000 <= now) continue;
    // Python refuses the whole file when this does not go with the domain.
    fields[1] = domain.startsWith(".") ? "TRUE" : "FALSE";
    const cookie = fields.join("\t");
    youtube.set(keyOf(cookie), cookie);
  }
  return { any, cookies: [...youtube.values()] };
}

export function createYoutubeAccount({
  documents,
  dir,
  now = Date.now,
}: {
  documents: Documents;
  /** Holds the files of the runs, and only while they run. */
  dir: string;
  now?: () => number;
}) {
  // What a run left behind when Kestrel was killed.
  rmSync(dir, { recursive: true, force: true });
  const stored = () => documents.get<Stored>(youtubeSettingsKey) ?? nothing;
  const save = (next: Stored) => documents.put(youtubeSettingsKey, next);

  /** Takes back what the run that began with `given` made of its file. */
  function takeBack(given: Stored, text: string, succeeded: boolean): void {
    const current = stored();
    if (current.id !== given.id || !current.cookies.length) return;
    const { any, cookies } = readCookies(text, now());
    // A file cut short says nothing.
    if (!any) return;
    // YouTube takes the login out of the cookies it does not accept. They are of no use any more.
    if (!signedIn(cookies)) return save({ ...nothing, state: "rejected" });
    // Only what this run changed: another one may have ended meanwhile.
    const before = new Map(given.cookies.map((c) => [keyOf(c), c]));
    const merged = new Map(current.cookies.map((c) => [keyOf(c), c]));
    for (const cookie of cookies) {
      const key = keyOf(cookie);
      if (before.get(key) !== cookie) merged.set(key, cookie);
      before.delete(key);
    }
    for (const [key, cookie] of before)
      if (merged.get(key) === cookie) merged.delete(key);
    save({
      ...current,
      cookies: [...merged.values()],
      ...(succeeded && { state: "accepted", accepted_at: now() }),
    });
  }

  return {
    /** Never the cookies themselves: they are a login. */
    status() {
      const { state, accepted_at } = stored();
      return { state, accepted_at };
    },

    /** Which cookies these are; other ones have another id. */
    id: () => stored().id,

    /** Whether there are cookies to ask with. */
    ready: () => stored().cookies.length > 0,

    /** Saves the YouTube cookies of a cookies.txt; "" removes them. No error repeats what was sent. */
    set(text: string): void {
      if (!text.trim()) return save(nothing);
      const refuse = (message: string) =>
        invalidFields([{ field: "cookies", code: "invalid", message }]);
      if (text.length > maxFile)
        throw refuse("This file is too large: export YouTube's cookies only");
      const { any, cookies } = readCookies(text, now());
      if (!any)
        throw refuse(
          "This is not a cookies.txt file. Choose the file itself: copied text can lose its tabs",
        );
      if (!signedIn(cookies))
        throw refuse(
          "These cookies hold no YouTube login. Sign in to YouTube first, then export them again",
        );
      if (cookies.join("\n").length > maxKept)
        throw refuse("There are too many YouTube cookies in this file");
      save({
        id: crypto.randomUUID(),
        cookies,
        state: "new",
        accepted_at: null,
      });
    },

    /** Runs `work` with a file of the cookies, and what takes their values out of a text. `ended` says whether it came to its end, and so wrote the file whole. */
    async withFile<T extends { ended: boolean; succeeded: boolean }>(
      work: (file: string, redact: (text: string) => string) => Promise<T>,
    ): Promise<T> {
      const given = stored();
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = join(dir, `${crypto.randomUUID()}.txt`);
      try {
        writeFileSync(
          file,
          `# Netscape HTTP Cookie File\n${given.cookies.join("\n")}\n`,
          { mode: 0o600, flag: "wx" },
        );
        const result = await work(file, redactor(given.cookies));
        if (result.ended)
          takeBack(given, readFileSync(file, "utf8"), result.succeeded);
        return result;
      } finally {
        rmSync(file, { force: true });
      }
    },
  };
}

export type YoutubeAccount = ReturnType<typeof createYoutubeAccount>;
