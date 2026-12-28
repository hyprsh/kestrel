import {
  getVersionDefaults,
  listProfiles,
  listProfileDetails,
  listProfileSuggestions,
  patchVersionDefaults,
} from "@contract/profiles.ts";
import type { Reply } from "@contract/route.ts";
import { on } from "./v2";

export type Profile = Reply<typeof listProfiles>["items"][number];
export type VersionDefaults = Reply<typeof getVersionDefaults>;

export const profile = (
  key: string,
  name: string,
  over: Partial<Profile> = {},
): Profile => ({
  key,
  name,
  release_family: "bluray-web",
  resolution: "hd",
  any: false,
  language_rule: "primary",
  original_language: "reject",
  enabled: true,
  custom: false,
  kinds: ["movie", "series"],
  ...over,
});

export const profileList = (items: Profile[], from_config_file = false) => ({
  items,
  from_config_file,
});

/** HD Profiles by default, UHD off. */
const hdDefaults = (): VersionDefaults => ({
  movie: { hd: "hd-primary", uhd: null },
  series: { hd: "hd-primary", uhd: null },
  from_config_file: false,
});

/** The Version defaults, served statefully. `onPatch` hears what was sent. */
export function versionDefaultsHandlers(
  start: VersionDefaults = hdDefaults(),
  onPatch: (body: unknown) => void = () => {},
  { keep = true } = {},
) {
  let defaults = start;
  return [
    on(getVersionDefaults, ({ response }) => response(200).json(defaults)),
    on(patchVersionDefaults, async ({ request, response }) => {
      const body = await request.json();
      onPatch(body);
      const next = {
        ...defaults,
        movie: { ...defaults.movie, ...body.movie },
        series: { ...defaults.series, ...body.series },
      };
      if (keep) defaults = next;
      return response(200).json(next);
    }),
  ];
}

/** A household with no Profiles listed. */
export const noProfileHandlers = () => [
  on(listProfiles, ({ response }) => response(200).json(profileList([]))),
  on(listProfileSuggestions, ({ response }) =>
    response(200).json({ groups: [] }),
  ),
  on(listProfileDetails, ({ response }) => response(200).json({ items: [] })),
  ...versionDefaultsHandlers(hdDefaults(), undefined, { keep: false }),
];
