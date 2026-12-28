// The provider keys by precedence: the override set in the UI, then KESTREL_TMDB_API_KEY / KESTREL_TVDB_API_KEY, then
// the key built into the release. An empty value falls through to the next source.

/** Set at build time with `bun build --define KESTREL_EMBEDDED_TMDB_KEY='"…"'`; absent in a build from source. */
declare const KESTREL_EMBEDDED_TMDB_KEY: string;
declare const KESTREL_EMBEDDED_TVDB_KEY: string;

/** The settings section holding the UI's overrides. */
export const metadataSettingsKey = "metadata";

/** The overrides as stored. */
export interface KeyOverrides {
  tmdb_api_key?: string;
  tvdb_api_key?: string;
}

/** Where the overrides live; the settings module provides it. */
export interface OverrideStore {
  read(): KeyOverrides;
  write(overrides: KeyOverrides): void;
}

export type Provider = "tmdb" | "tvdb";

/** Whose key a provider call uses: the user's own, the project's built into the release, or none at all. */
export type Origin = "own" | "project" | null;

export interface KeySources {
  overrides?: OverrideStore;
  env?: Partial<Record<Provider, string>>;
  embedded?: Partial<Record<Provider, string>>;
}

/** The keys built into this executable. */
export function embeddedKeys(): Record<Provider, string> {
  return {
    tmdb:
      typeof KESTREL_EMBEDDED_TMDB_KEY === "string"
        ? KESTREL_EMBEDDED_TMDB_KEY
        : "",
    tvdb:
      typeof KESTREL_EMBEDDED_TVDB_KEY === "string"
        ? KESTREL_EMBEDDED_TVDB_KEY
        : "",
  };
}

export class Keys {
  #sources: KeySources;

  constructor(sources: KeySources) {
    this.#sources = sources;
  }

  #resolve(provider: Provider): { key: string; origin: Origin } {
    const override = this.#sources.overrides?.read()[`${provider}_api_key`];
    const own = override || this.#sources.env?.[provider];
    if (own) return { key: own, origin: "own" };
    const embedded = this.#sources.embedded?.[provider];
    return embedded
      ? { key: embedded, origin: "project" }
      : { key: "", origin: null };
  }

  /** The key to use, or "" when no source has one. */
  key(provider: Provider): string {
    return this.#resolve(provider).key;
  }

  origin(provider: Provider): Origin {
    return this.#resolve(provider).origin;
  }

  /** Which keys the UI has overridden. The keys themselves are secrets and are never read back out. */
  overridden(): Record<Provider, boolean> {
    const stored = this.#sources.overrides?.read() ?? {};
    return { tmdb: !!stored.tmdb_api_key, tvdb: !!stored.tvdb_api_key };
  }

  /** Saves the UI's overrides: an absent key stays as it is, "" clears it. */
  setOverrides(change: Partial<Record<Provider, string>>): void {
    const store = this.#sources.overrides;
    if (!store)
      throw new Error("metadata: no settings to keep a key override in");
    const next = { ...store.read() };
    if (change.tmdb !== undefined) next.tmdb_api_key = change.tmdb;
    if (change.tvdb !== undefined) next.tvdb_api_key = change.tvdb;
    store.write(next);
  }
}
