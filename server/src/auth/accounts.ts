import { Problem } from "../api/problem.ts";
import type { Guard } from "../api/router.ts";
import type { Store } from "../db/store.ts";
import type { Documents } from "../settings/documents.ts";
import { clientIp, reverseProxy, trusts } from "./proxy.ts";
import { createThrottle } from "./throttle.ts";

export const cookieName = "kestrel_session";
export const minPasswordLength = 8;
/** Counted in characters, not UTF-16 units. */
export const tooShort = (password: string) =>
  [...password].length < minPasswordLength;
const sessionMs = 30 * 24 * 60 * 60_000;
// The least a session's expiry is moved by, so that not every request writes.
const slideMs = 60 * 60_000;

// argon2id with OWASP's minimum: 19 MiB and 2 passes. A hash records its own parameters.
const argon = {
  algorithm: "argon2id",
  memoryCost: 19 * 1024,
  timeCost: 2,
} as const;

export interface AccountOptions {
  store: Store;
  documents: Documents;
  baseUrl: string;
  /** KESTREL_API_KEY, or "". */
  apiKey?: string;
  now?: () => number;
}

const sha256 = (text: string) =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");
const tooMany = (waitMs: number) =>
  new Problem(429, "rate_limited", "too many failed attempts", {
    retryAfter: waitMs / 1000,
  });

/** The one admin account, its sessions, the API key, and who is calling. */
export function createAccounts({
  store: { db },
  documents,
  baseUrl,
  apiKey: fixedKey = "",
  now = Date.now,
}: AccountOptions) {
  const throttle = createThrottle(now);
  const startedAt = now();
  // What a wrong username is verified against, so that timing does not tell it from a wrong password.
  const dummy = Bun.password.hashSync("kestrel", argon);
  // Deleted, so that it stays dead once the variable is removed again.
  if (fixedKey) db.run("DELETE FROM api_key");

  const account = () =>
    db
      .query<{ username: string; password_hash: string }, []>(
        "SELECT username, password_hash FROM account",
      )
      .get();

  const storedKey = () =>
    fixedKey
      ? {
          hash: sha256(fixedKey),
          prefix: fixedKey.slice(0, 8),
          createdAt: startedAt,
        }
      : db
          .query<{ hash: string; prefix: string; createdAt: number }, []>(
            "SELECT hash, prefix, created_at AS createdAt FROM api_key",
          )
          .get();

  function cookie(token: string, secure: boolean): string {
    const age = token ? sessionMs / 1000 : 0;
    return new Bun.Cookie(cookieName, token, {
      path: baseUrl || "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
      maxAge: age,
    }).toString();
  }

  const sessionToken = (request: Request) =>
    new Bun.CookieMap(request.headers.get("Cookie") ?? "").get(cookieName);

  /** The client's address and whether it came over TLS, believing only a trusted proxy's headers. */
  function connection(request: Request, socket: string) {
    const proxy = reverseProxy(documents);
    const forwardedTls =
      trusts(proxy, socket) &&
      request.headers.get("X-Forwarded-Proto")?.toLowerCase() === "https";
    return {
      ip: clientIp(proxy, socket, request.headers.get("X-Forwarded-For")),
      secure: request.url.startsWith("https:") || forwardedTls,
    };
  }

  // Extends a live session by another 30 days and says whether it was live.
  function slide(token: string): boolean {
    const id = sha256(token);
    const found = db
      .query<{ expires_at: number }, [string, number]>(
        "SELECT expires_at FROM sessions WHERE id = ? AND expires_at > ? AND requester_id IS NULL",
      )
      .get(id, now());
    if (!found) return false;
    if (found.expires_at < now() + sessionMs - slideMs)
      db.query("UPDATE sessions SET expires_at = ? WHERE id = ?").run(
        now() + sessionMs,
        id,
      );
    return true;
  }

  function recordUntrusted(ip: string, value: string): void {
    try {
      db.query(
        `INSERT INTO untrusted_proxy_headers (ip, value, count, first_seen, last_seen) VALUES (?1, ?2, 1, ?3, ?3)
         ON CONFLICT (ip) DO UPDATE SET value = ?2, count = count + 1, last_seen = ?3`,
      ).run(ip, value.slice(0, 200), now());
    } catch (error) {
      // Bookkeeping that fails must not turn a login away.
      console.error("recording an untrusted login header:", error);
    }
  }

  const guard: Guard = {
    accountExists: () => account() !== null,
    authenticate(request, socket, headers) {
      const username = account()?.username;
      if (username === undefined) return null;
      const { ip, secure } = connection(request, socket);

      // An API key decides on its own, and a bad one is throttled like a failed login.
      const key = request.headers.get("X-Api-Key");
      if (key) {
        const wait = throttle.wait(ip);
        if (wait) throw tooMany(wait);
        if (sha256(key) !== storedKey()?.hash) {
          throttle.fail(ip);
          throw new Problem(401, "unauthenticated", "invalid API key");
        }
        throttle.reset(ip);
        return { method: "api_key", name: "" };
      }

      // A login header is believed from a trusted address only; from any other it is ignored and recorded.
      const proxy = reverseProxy(documents);
      const user = proxy.enabled
        ? request.headers.get(proxy.header)?.trim()
        : "";
      if (user) {
        if (trusts(proxy, socket)) return { method: "proxy", name: user };
        recordUntrusted(socket, user);
      }

      const token = sessionToken(request);
      if (!token || !slide(token)) return null;
      headers.append("Set-Cookie", cookie(token, secure));
      return { method: "session", name: username };
    },
  };

  /** Stores a new session and returns the cookie that carries it. */
  function startSession(secure: boolean): string {
    const token = Buffer.from(
      crypto.getRandomValues(new Uint8Array(32)),
    ).toString("base64url");
    db.query(
      "INSERT INTO sessions (id, created_at, expires_at) VALUES (?, ?, ?)",
    ).run(sha256(token), now(), now() + sessionMs);
    return cookie(token, secure);
  }

  return {
    guard,
    account,
    connection,
    startSession,

    /** false when an account exists already. */
    create(username: string, password: string): boolean {
      const hash = Bun.password.hashSync(password, argon);
      return (
        db
          .query(
            "INSERT INTO account (id, username, password_hash, created_at, updated_at) VALUES (1, ?1, ?2, ?3, ?3) ON CONFLICT DO NOTHING",
          )
          .run(username, hash, now()).changes === 1
      );
    },

    /** The session cookie for a right password. Throws a Problem for a wrong or throttled one. */
    async login(
      request: Request,
      socket: string,
      username: string,
      password: string,
    ): Promise<string> {
      const { ip, secure } = connection(request, socket);
      const wait = throttle.wait(ip);
      if (wait) throw tooMany(wait);
      const found = account();
      const userOk = username === found?.username;
      // Counted before the check, which takes a while: guesses sent all at once must not all be free.
      throttle.fail(ip);
      const passwordOk = await Bun.password.verify(
        password,
        userOk ? found!.password_hash : dummy,
      );
      if (!userOk || !passwordOk)
        throw new Problem(401, "unauthenticated", "wrong username or password");
      throttle.reset(ip);
      return startSession(secure);
    },

    /** Ends the request's session and returns the cookie that clears it. */
    logout(request: Request, socket: string): string {
      const token = sessionToken(request);
      if (token)
        db.query("DELETE FROM sessions WHERE id = ?").run(sha256(token));
      return cookie("", connection(request, socket).secure);
    },

    logoutEverywhere(request: Request, socket: string): string {
      db.run("DELETE FROM sessions");
      return cookie("", connection(request, socket).secure);
    },

    verify: (password: string) =>
      Bun.password.verify(password, account()?.password_hash ?? dummy),

    /** Makes the stored account this one, ending the sessions only for a new password. false when it already was. */
    declare(username: string, password: string): boolean {
      const found = account();
      if (!found) return this.create(username, password);
      if (!Bun.password.verifySync(password, found.password_hash))
        this.change(username, password);
      else if (found.username !== username)
        db.query("UPDATE account SET username = ?, updated_at = ?").run(
          username,
          now(),
        );
      else return false;
      return true;
    },

    /** Sets the username and password, and ends every admin session but the request's. */
    change(username: string, password: string, keep?: Request): void {
      db.query(
        "UPDATE account SET username = ?, password_hash = ?, updated_at = ?",
      ).run(username, Bun.password.hashSync(password, argon), now());
      const token = keep && sessionToken(keep);
      db.query(
        "DELETE FROM sessions WHERE requester_id IS NULL AND id != ?",
      ).run(token ? sha256(token) : "");
    },

    apiKey: () => {
      const key = storedKey();
      return {
        prefix: key?.prefix ?? null,
        createdAt: key?.createdAt ?? null,
        fromEnvironment: fixedKey !== "",
      };
    },

    /** Replaces the key and returns the new one, which is kept only as its hash. */
    createApiKey(): string {
      if (fixedKey)
        throw new Problem(
          409,
          "conflict",
          "the API key is set by KESTREL_API_KEY; remove the variable to generate one here",
        );
      const key = `kst_${base32(crypto.getRandomValues(new Uint8Array(32)))}`;
      db.query(
        "INSERT OR REPLACE INTO api_key (id, hash, prefix, created_at) VALUES (1, ?, ?, ?)",
      ).run(sha256(key), key.slice(0, 8), now());
      return key;
    },

    pruneSessions: () =>
      db.query("DELETE FROM sessions WHERE expires_at <= ?").run(now()).changes,
  };
}

export type Accounts = ReturnType<typeof createAccounts>;

/** RFC 4648 base32 without padding. */
function base32(bytes: Uint8Array): string {
  const bits = Array.from(bytes, (byte) =>
    byte.toString(2).padStart(8, "0"),
  ).join("");
  return bits.replace(
    /.{1,5}/g,
    (chunk) =>
      "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(chunk.padEnd(5, "0"), 2)]!,
  );
}
