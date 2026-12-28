import { Note } from "../components/Note";
import {
  ApiError,
  useImportProfile,
  usePatchProfile,
  useProfileSuggestions,
  useProfiles,
  useProfilesDeclared,
  type Profile,
  type ProfileSuggestion,
} from "../api/queries";
import { useVersionDefaults } from "../api/settings";
import { SettingsCard } from "../layout/SettingsPage";
import { defaultFor, kindsText, languageText, usePrimaryName } from "./recipe";
import { Suggested } from "./Suggested";
import { Checkbox } from "../components/Checkbox";

/**
 * The suggestions that fit the Version defaults: the Original-Language twin of each default (HD gives HD Original) and Any for each
 * HD default. The server already leaves out what the household has, enabled or not. The recipe is the Profile's own:
 * its resolution, Release Family and language rule.
 */
function fitting(
  defaults: readonly Profile[],
  offered: readonly ProfileSuggestion[],
): ProfileSuggestion[] {
  const same = (
    s: ProfileSuggestion,
    d: Profile,
    any: boolean,
    rule: Profile["language_rule"],
  ) =>
    s.release_family === d.release_family &&
    s.resolution === d.resolution &&
    s.any === any &&
    s.language_rule === rule;
  return offered.filter((s) =>
    defaults.some((d) => {
      const twin =
        d.language_rule === "primary" && same(s, d, d.any, "original");
      const any =
        d.resolution === "hd" &&
        d.release_family === "bluray-web" &&
        same(s, d, true, d.language_rule);
      return twin || any;
    }),
  );
}

const problemText = (e: unknown) =>
  e instanceof ApiError
    ? e.message
    : "Could not change the Profile. Try again.";

/**
 * The wizard's Profiles step: which Profiles to enable. Every Profile the household has is listed, the enabled ones
 * ticked (a Version default can't be unticked) and a disabled one unticked, so ticking it enables it again. Then the
 * suggestions that fit the Version defaults, unticked: ticking one imports it enabled. The Suggested list below starts open.
 */
export function EnableProfiles() {
  const profiles = useProfiles();
  const defaults = useVersionDefaults();
  const declared = useProfilesDeclared();
  const suggestions = useProfileSuggestions();
  const patch = usePatchProfile();
  const add = useImportProfile();
  const primary = usePrimaryName();
  if (!profiles.data || !defaults.data) return null;

  const chosen = profiles.data.filter(
    (p) => p.enabled && defaultFor(p.key, defaults.data),
  );
  const offered = fitting(
    chosen,
    (suggestions.data ?? []).flatMap((g) => g.items),
  );
  const pending = patch.isPending || add.isPending;
  const failed = patch.isError ? patch.error : add.isError ? add.error : null;

  return (
    <div className="flex flex-col gap-2.5">
      <SettingsCard>
        {profiles.data.map((p) => {
          const uses = defaultFor(p.key, defaults.data);
          const locked = p.enabled && uses !== "";
          return (
            <div key={p.key} className="px-4 py-3">
              <Checkbox
                checked={p.enabled}
                disabled={locked || pending || declared}
                onChange={(enabled) =>
                  patch.mutate({ key: p.key, patch: { enabled } })
                }
                description={
                  locked
                    ? `The default for ${uses}, so it stays enabled`
                    : `${kindsText(p.kinds)} · ${languageText(p.language_rule, primary)}`
                }
              >
                {p.name}
              </Checkbox>
            </div>
          );
        })}
        {offered.map((s) => (
          <div
            key={`${s.release_family}-${s.resolution}-${s.language_rule}`}
            className="px-4 py-3"
          >
            <Checkbox
              checked={false}
              disabled={pending || declared}
              onChange={() => add.mutate(s)}
              description={`Suggested · ${kindsText(s.kinds)} · ${languageText(s.language_rule, primary)}`}
            >
              {s.name}
            </Checkbox>
          </div>
        ))}
      </SettingsCard>
      {failed && (
        <Note variant="error" size="small">
          {problemText(failed)}
        </Note>
      )}
      <Suggested startOpen />
    </div>
  );
}
