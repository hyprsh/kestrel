import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { Body, Reply } from "@contract/route.ts";
import type { Infer } from "@contract/schema.ts";
import {
  changePassword,
  completeSetup,
  createAccount,
  createApiKey,
  getApiKey,
  getMe,
  getSetup,
  login,
  logout,
  logoutEverywhere,
  type me,
} from "@contract/auth.ts";
import {
  createProfile,
  deleteProfile,
  listProfileSuggestions,
  listProfiles,
  patchProfile,
  type profile,
} from "@contract/profiles.ts";
import {
  createPluginInstance,
  deletePluginInstance,
  listPluginInstances,
  listPluginOptions,
  listPlugins,
  testPluginConfig,
  testPluginInstance,
  updatePluginInstance,
  type pluginField,
  type pluginInstance,
  type pluginManifest,
  type pluginOption,
} from "@contract/plugins.ts";
import { reverseProxy } from "@contract/settings.ts";
import {
  addTitle,
  getTitle,
  listEpisodes,
  listTitles,
  linkSeries,
  lookup,
  lookupSeriesOverview,
  lookupTitle,
  monitorEpisodes,
  patchSeason,
} from "@contract/library.ts";
import { getSystem } from "@contract/system.ts";
import { ApiError } from "./errors";
import { call } from "./v2";

type Me = Infer<typeof me>;

/** What the server says about this browser: no account yet, not logged in, or logged in. */
export type Auth =
  | { state: "setup_required" }
  | { state: "unauthenticated" }
  | { state: "ok"; me: Me };

export { ApiError };

export function useSystem() {
  return useQuery({ queryKey: ["system"], queryFn: () => call(getSystem) });
}

/** The SPA's first call: decides between the wizard, the login card and the app. */
export function useAuth() {
  return useQuery({
    queryKey: ["auth"],
    retry: false,
    queryFn: async (): Promise<Auth> => {
      try {
        return { state: "ok", me: await call(getMe) };
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          return {
            state:
              error.code === "setup_required"
                ? "setup_required"
                : "unauthenticated",
          };
        throw error;
      }
    },
  });
}

/** A change of who is logged in: everything shown is read again. */
function useAuthMutation<V>(send: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) => {
      await send(v);
    },
    onSuccess: () => qc.resetQueries(),
  });
}

export const useCreateAccount = () =>
  useAuthMutation((body: { username: string; password: string }) =>
    call(createAccount, { body }),
  );

export const useLogin = () =>
  useAuthMutation((body: { username: string; password: string }) =>
    call(login, { body }),
  );

export const useLogout = () => useAuthMutation(() => call(logout));

export const useLogoutEverywhere = () =>
  useAuthMutation(() => call(logoutEverywhere));

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) =>
      call(changePassword, { body }),
  });
}

export type ReverseProxy = Reply<typeof reverseProxy.get>;
export type ReverseProxySettings = Body<typeof reverseProxy.patch>;

export function useApiKey() {
  return useQuery({ queryKey: ["api-key"], queryFn: () => call(getApiKey) });
}

/** Generates the key, or rotates it when one exists. The returned key is shown once and never again. */
export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await call(createApiKey)).key,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["api-key"] }),
  });
}

export function useReverseProxy() {
  return useQuery({
    queryKey: ["reverse-proxy"],
    queryFn: () => call(reverseProxy.get),
  });
}

export function useSaveReverseProxy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: ReverseProxySettings) =>
      call(reverseProxy.patch, { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reverse-proxy"] }),
  });
}

// ---- plugins ----

export type PluginManifest = Infer<typeof pluginManifest>;
export type PluginField = Infer<typeof pluginField>;
export type PluginInstance = Infer<typeof pluginInstance>;
export type PluginOption = Infer<typeof pluginOption>;
/** Settings by manifest field key; `null` clears a field and a secret left out is kept. */
export type PluginConfig = { [key: string]: unknown };

/** Every built-in plugin's manifest; the forms are drawn from these. */
export function usePlugins() {
  return useQuery({
    queryKey: ["plugins"],
    queryFn: async () => (await call(listPlugins)).items,
  });
}

export function usePluginInstances() {
  return useQuery({
    queryKey: ["plugin-instances"],
    queryFn: async () => (await call(listPluginInstances)).items,
  });
}

/**
 * Saves the form: a PATCH when `instance` is given, otherwise a create. `name`,
 * `enabled` and `priority` are sent only when given (forms that manage several
 * instances); otherwise a create is named after the plugin.
 */
export function useSavePluginInstance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: {
      pluginId: string;
      name: string;
      config: PluginConfig;
      instance?: PluginInstance;
      managed?: { name: string; enabled: boolean; priority: number };
    }) =>
      v.instance
        ? call(updatePluginInstance, {
            params: { id: v.instance.id },
            body: { ...v.managed, config: v.config },
          })
        : call(createPluginInstance, {
            body: {
              plugin_id: v.pluginId,
              name: v.name,
              ...v.managed,
              config: v.config,
            },
          }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["plugin-instances"] }),
        qc.invalidateQueries({ queryKey: ["setup"] }),
      ]),
  });
}

/** Switches an instance on or off from its row, sending only `enabled`. */
export function useSetInstanceEnabled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: number; enabled: boolean }) =>
      call(updatePluginInstance, {
        params: { id: v.id },
        body: { enabled: v.enabled },
      }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["plugin-instances"] }),
        qc.invalidateQueries({ queryKey: ["setup"] }),
      ]),
  });
}

export function useDeletePluginInstance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(deletePluginInstance, { params: { id } }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["plugin-instances"] }),
        qc.invalidateQueries({ queryKey: ["setup"] }),
      ]),
  });
}

/**
 * Tests the form as it stands and, when the connection works, fetches the live
 * choices of the manifest's `live` fields (SABnzbd's categories).
 */
export function useTestPlugin() {
  return useMutation({
    mutationFn: async (v: {
      manifest: PluginManifest;
      config: PluginConfig;
      instance?: PluginInstance;
    }) => {
      const result = v.instance
        ? await call(testPluginInstance, {
            params: { id: v.instance.id },
            body: { config: v.config },
          })
        : await call(testPluginConfig, {
            body: { plugin_id: v.manifest.id, config: v.config },
          });
      const options: Record<string, PluginOption[]> = {};
      if (result.ok) {
        for (const f of v.manifest.fields.filter((f) => f.live)) {
          // A field whose choices can't be had stays free text.
          const choices = await call(listPluginOptions, {
            params: { plugin_id: v.manifest.id, field: f.key },
            body: { config: v.config, instance_id: v.instance?.id ?? null },
          }).catch(() => undefined);
          if (choices) options[f.key] = choices.items;
        }
      }
      return { result, options };
    },
  });
}

// ---- Primary Language and Profiles ----

export type Profile = Infer<typeof profile>;
export type ProfilePatch = Body<typeof patchProfile>;
export type ProfileSuggestion = Reply<
  typeof listProfileSuggestions
>["groups"][number]["items"][number];

/** The Profiles the household could add, grouped by Release Family. */
export function useProfileSuggestions() {
  return useQuery({
    queryKey: ["profile-suggestions"],
    queryFn: async () => (await call(listProfileSuggestions)).groups,
  });
}

/** Adds a suggestion as an enabled Profile. */
export function useImportProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: ProfileSuggestion) =>
      call(createProfile, {
        body: {
          release_family: s.release_family,
          resolution: s.resolution,
          any: s.any,
          language_rule: s.language_rule,
        },
      }),
    onSuccess: () => invalidateProfiles(qc),
  });
}

const profilesQuery = {
  queryKey: ["profiles"],
  queryFn: () => call(listProfiles),
};

export function useProfiles() {
  return useQuery({ ...profilesQuery, select: (list) => list.items });
}

/** Whether the Config File declares the Profiles: all of them or none. */
export const useProfilesDeclared = () =>
  useQuery({ ...profilesQuery, select: (list) => list.from_config_file })
    .data ?? false;

export function usePatchProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; patch: ProfilePatch }) =>
      call(patchProfile, { params: { key: v.key }, body: v.patch }),
    onSuccess: () => invalidateProfiles(qc),
  });
}

/** A Profile changed, was made or went: the list, the details with their counts, the Overview's cutoff count, and the Titles, whose files its Cutoff judges. */
const invalidateProfiles = (qc: QueryClient) =>
  Promise.all(
    [
      "profiles",
      "profile-details",
      "profile-suggestions",
      "stats",
      "titles",
    ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
  );

/** Makes a custom Profile as a copy of another. */
export function useCreateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { name: string; copy_from: string }) =>
      call(createProfile, { body: v }),
    onSuccess: () => invalidateProfiles(qc),
  });
}

/** Deletes a custom Profile that no Version uses. */
export function useDeleteProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => call(deleteProfile, { params: { key } }),
    onSuccess: () => invalidateProfiles(qc),
  });
}

// ---- Library: lookup and Titles ----

export type TitleRow = Reply<typeof listTitles>["items"][number];
export type TitleDetail = Reply<typeof getTitle>;
export type LookupResult = Reply<typeof lookup>["items"][number];
export type LookupDetail = Reply<typeof lookupTitle>;
export type TitleCreate = Body<typeof addTitle>;

/** The whole Library as compact rows; the SPA filters it locally. */
export function useTitles() {
  return useQuery({
    queryKey: ["titles"],
    queryFn: async () =>
      (await call(listTitles, { query: { limit: 10000 } })).items,
  });
}

/** The query of one Title's detail, for `useTitle` and for code that reads several Titles at once (`useQueries`). */
export const titleQuery = (id: number) => ({
  queryKey: ["titles", id] as const,
  queryFn: () => call(getTitle, { params: { id } }),
});

export function useTitle(id: number | null) {
  return useQuery({ ...titleQuery(id ?? 0), enabled: id !== null });
}

/** One search across both kinds in the add menu, best match first, with a "Did you mean …?" title when it differs a lot. */
export function useLookup(q: string) {
  return useQuery({
    queryKey: ["lookup", q],
    enabled: q.trim().length > 0,
    retry: false,
    queryFn: () => call(lookup, { query: { q } }),
  });
}

/** A search result with the Profiles its Title page preselects. */
export const lookupDetailQuery = (
  kind: LookupResult["kind"],
  tmdbId: number,
) => ({
  queryKey: ["lookup", kind, tmdbId] as const,
  retry: false,
  queryFn: () => call(lookupTitle, { params: { kind, tmdb_id: tmdbId } }),
});

export function useLookupDetail(kind: LookupResult["kind"], tmdbId: number) {
  return useQuery(lookupDetailQuery(kind, tmdbId));
}

/**
 * A Series' overview from TheTVDB, loaded apart from the lookup so the add
 * panel never waits for it; null for a Series Kestrel cannot find on TheTVDB.
 */
export function useSeriesOverview(tmdbId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["lookup", "series", tmdbId, "overview"],
    retry: false,
    enabled,
    queryFn: async () => {
      try {
        return await call(lookupSeriesOverview, {
          params: { tmdb_id: tmdbId },
        });
      } catch (error) {
        if (error instanceof ApiError && error.code === "not_on_tvdb")
          return null;
        throw error;
      }
    },
  });
}

export function useCreateTitle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TitleCreate) => call(addTitle, { body }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["titles"] }),
        qc.invalidateQueries({ queryKey: ["lookup"] }),
      ]),
  });
}

/** Sets by hand which TheTVDB Series a result is, which makes it addable. */
export function useLinkSeries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ tmdbId, tvdb }: { tmdbId: number; tvdb: string }) =>
      call(linkSeries, { params: { tmdb_id: tmdbId }, body: { tvdb } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["lookup"] }),
  });
}

// ---- Library: Series monitoring and the episode heat map ----

export type Episode = Reply<typeof listEpisodes>["items"][number];
export type SeriesMonitor = NonNullable<TitleDetail["series_monitor"]>;
/**
 * Narrows work on a Series Version (Search now, Manual search, deleting files)
 * to a season and, within it, episodes; none is the whole Series.
 */
export type EpisodeScope = { season?: number; episode_ids?: number[] };

/** A Series' episodes with one cell per Version. */
export const episodesQuery = (titleId: number) => ({
  queryKey: ["titles", titleId, "episodes"] as const,
  queryFn: async () =>
    (await call(listEpisodes, { params: { id: titleId } })).items,
});

export function useEpisodes(titleId: number, enabled = true) {
  return useQuery({ ...episodesQuery(titleId), enabled });
}

/** Runs a monitoring change on a Title, then reloads it, a Series' episodes and the list. */
function useMonitorMutation<V>(run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) => {
      await run(v);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["titles"] }),
  });
}

/** What to set of a season or of episodes: monitoring, the 4K Version wanting them, or both. */
export type MonitorChange = { monitored?: boolean; uhd?: boolean };

export const usePatchSeason = (titleId: number) =>
  useMonitorMutation(
    ({ season, ...body }: MonitorChange & { season: number }) =>
      call(patchSeason, { params: { id: titleId, season }, body }),
  );

export const useMonitorEpisodes = (titleId: number) =>
  useMonitorMutation(({ ids, ...change }: MonitorChange & { ids: number[] }) =>
    call(monitorEpisodes, {
      params: { id: titleId },
      body: { episode_ids: ids, ...change },
    }),
  );

// ---- setup progress ----

/** Where each wizard section stands. */
export function useSetup(enabled = true) {
  return useQuery({
    queryKey: ["setup"],
    enabled,
    queryFn: () => call(getSetup),
  });
}

/** Finishes setup; a 422 carries the missing sections as `fields`. */
export function useCompleteSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await call(completeSetup);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["setup"] }),
  });
}
