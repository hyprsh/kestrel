import { Entity } from "../components/Entity";
import { Note } from "../components/Note";
import { Select } from "../components/Select";
import { useState, type ReactNode } from "react";
import type { ProfileDetail } from "../api/downloads";
import {
  ApiError,
  useDeleteProfile,
  usePatchProfile,
  type Profile,
  type ProfilePatch,
} from "../api/queries";
import { plural } from "../format";
import { usePhone } from "../responsive";
import { useReport } from "../toasts";
import {
  fromGb,
  moved,
  qualityLabel,
  sameLadder,
  toGb,
  type Kind,
  type ProfileOverlay,
  type ProfileQuality,
} from "./ladder";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";
import { Toggle } from "../components/Toggle";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { Input } from "../components/Input";
import { Sheet } from "../components/Sheet";

/** What a Primary-Language Profile does with a Release that has the Original Language but no Primary-Language audio. */
const originalChoices: {
  value: Profile["original_language"];
  label: string;
}[] = [
  { value: "reject", label: "Primary Language audio" },
  {
    value: "offer",
    label: "Primary Language audio, or the original (offered for approval)",
  },
  {
    value: "accept",
    label: "Primary Language audio, or the original language",
  },
];

const scoreText = (n: number) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}`;

/** A whole number from a field; null for an empty one, NaN for text that is no number. */
const wholeNumber = (text: string): number | null =>
  text.trim() === ""
    ? null
    : /^[-−]?\d+$/.test(text.trim())
      ? Number(text.trim().replace("−", "-"))
      : NaN;

type Draft = {
  enabled: boolean;
  name: string;
  original: Profile["original_language"];
  ladder: Record<Kind, ProfileQuality[]>;
  cutoff: Record<Kind, string>;
  until: string;
  minScore: string;
  episode: [string, string];
  movie: [string, string];
};

function draftOf(p: Profile, d: ProfileDetail): Draft {
  return {
    enabled: p.enabled,
    name: p.name,
    original: p.original_language,
    ladder: { series: d.series?.ladder ?? [], movies: d.movies?.ladder ?? [] },
    cutoff: { series: d.series?.cutoff ?? "", movies: d.movies?.cutoff ?? "" },
    until:
      d.overlay.upgrade_until == null ? "" : String(d.overlay.upgrade_until),
    minScore: String(
      ((d.series?.ladder.length ? d.series : d.movies) ?? d.series)
        ?.min_score ?? 0,
    ),
    episode: [
      toGb(d.overlay.episode_size.min),
      toGb(d.overlay.episode_size.max),
    ],
    movie: [toGb(d.overlay.movie_size.min), toGb(d.overlay.movie_size.max)],
  };
}

/** The cutoff a draft really has: the quality chosen, as long as the list still accepts it. */
const effectiveCutoff = (d: Draft, kind: Kind) =>
  d.ladder[kind].some((q) => q.accepted && q.name === d.cutoff[kind])
    ? d.cutoff[kind]
    : "";

/** An overlay as one comparable string. */
const canon = (o: ProfileOverlay) => {
  const kind = (k: ProfileOverlay["series"]) => [
    k.cutoff ?? null,
    k.qualities ? k.qualities.map((q) => [q.name, q.accepted]) : null,
  ];
  return JSON.stringify([
    o.min_score ?? null,
    o.upgrade_until ?? null,
    kind(o.series),
    kind(o.movies),
    [o.episode_size.min ?? null, o.episode_size.max ?? null],
    [o.movie_size.min ?? null, o.movie_size.max ?? null],
  ]);
};

/**
 * The overlay a draft saves, or null when it changes nothing. A field left as it was keeps the stored value exactly
 * (a size shown in rounded GB is not rewritten), and a quality list that is TRaSH's own is saved as none.
 */
function overlayOf(
  d: Draft,
  start: Draft,
  detail: ProfileDetail,
): { overlay: ProfileOverlay | null; invalid?: string } {
  const was = detail.overlay;
  const untilNumber = wholeNumber(d.until);
  if (Number.isNaN(untilNumber))
    return { overlay: null, invalid: "Upgrade until Score is a whole number." };
  let minScore = was.min_score;
  if (d.minScore !== start.minScore) {
    const n = wholeNumber(d.minScore);
    if (Number.isNaN(n))
      return { overlay: null, invalid: "Minimum Score is a whole number." };
    minScore = n;
  }
  const size = (
    now: [string, string],
    was0: [string, string],
    stored: { min?: number | null; max?: number | null },
    label: string,
  ) => {
    const min = now[0] === was0[0] ? (stored.min ?? null) : fromGb(now[0]);
    const max = now[1] === was0[1] ? (stored.max ?? null) : fromGb(now[1]);
    if (min && max && min > max)
      return { error: `${label}: the smallest size is above the largest.` };
    return { min, max };
  };
  const episode = size(
    d.episode,
    start.episode,
    was.episode_size,
    "Size per episode",
  );
  if ("error" in episode) return { overlay: null, invalid: episode.error };
  const movie = size(d.movie, start.movie, was.movie_size, "Size per Movie");
  if ("error" in movie) return { overlay: null, invalid: movie.error };
  const kind = (k: Kind) => {
    const own = detail[k];
    return {
      cutoff: effectiveCutoff(d, k) || null,
      qualities:
        !own || sameLadder(d.ladder[k], own.trash_ladder) ? null : d.ladder[k],
    };
  };
  const overlay: ProfileOverlay = {
    min_score: minScore,
    upgrade_until: untilNumber,
    series: kind("series"),
    movies: kind("movies"),
    episode_size: { min: episode.min, max: episode.max },
    movie_size: { min: movie.min, max: movie.max },
  };
  // Compare with what is stored.
  const stored = canon(was);
  return { overlay: canon(overlay) === stored ? null : overlay };
}

/**
 * One Profile in a side sheet: the reorderable quality list (best first; a row's handle drags it, Alt and the arrow keys on it or its menu move it), where
 * Upgrades stop (the cutoff quality and Score), the minimum Score, the size limits, the audio and a summary of the Custom
 * Formats, which come from TRaSH and are shown, not edited. Nothing is saved until Save.
 */
export function ProfileSheet({
  profile: p,
  detail,
  declared,
  onClose,
}: {
  profile: Profile;
  detail?: ProfileDetail;
  declared: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <Sheet.Content
        className="w-[92%] max-w-[440px]"
        aria-label={`Edit ${p.name}`}
      >
        <Sheet.Header>
          <Sheet.Title>{p.name}</Sheet.Title>
        </Sheet.Header>
        {detail ? (
          <SheetForm
            profile={p}
            detail={detail}
            declared={declared}
            onClose={onClose}
          />
        ) : (
          <div className="flex-1 px-5 py-4">
            <p className="text-[13px]/4.5 text-muted-foreground">
              Loading the Profile…
            </p>
          </div>
        )}
      </Sheet.Content>
    </Sheet>
  );
}

function SheetForm({
  profile: p,
  detail,
  declared,
  onClose,
}: {
  profile: Profile;
  detail: ProfileDetail;
  declared: boolean;
  onClose: () => void;
}) {
  const patch = usePatchProfile();
  const remove = useDeleteProfile();
  const phone = usePhone();
  const report = useReport();
  const [start] = useState(() => draftOf(p, detail));
  const [draft, setDraft] = useState(start);
  const [kind, setKind] = useState<Kind>(
    detail.series?.ladder.length ? "series" : "movies",
  );
  const [allFormats, setAllFormats] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [live, setLive] = useState("");

  const scoring = detail[kind];
  const ladder = draft.ladder[kind];
  const cutoff = effectiveCutoff(draft, kind);
  const set = (change: Partial<Draft>) =>
    setDraft((d) => ({ ...d, ...change }));
  const setLadder = (next: ProfileQuality[]) =>
    setDraft((d) => ({ ...d, ladder: { ...d.ladder, [kind]: next } }));
  // The list announces each move itself.
  const move = (from: number, to: number) => setLadder(moved(ladder, from, to));
  const toggle = (name: string) =>
    setLadder(
      ladder.map((q) =>
        q.name === name ? { ...q, accepted: !q.accepted } : q,
      ),
    );
  const reset = () => {
    setDraft((d) => {
      const trash = scoring?.trash_ladder ?? [];
      const keep = trash.some((q) => q.accepted && q.name === d.cutoff[kind])
        ? d.cutoff[kind]
        : "";
      return {
        ...d,
        ladder: { ...d.ladder, [kind]: trash },
        cutoff: { ...d.cutoff, [kind]: keep },
        minScore: String(scoring?.trash_min_score ?? 0),
      };
    });
    setLive("The qualities are back as TRaSH has them");
  };
  const atTrash =
    !scoring ||
    (sameLadder(ladder, scoring.trash_ladder) &&
      draft.minScore === String(scoring.trash_min_score));

  const { overlay, invalid } = overlayOf(draft, start, detail);
  const changes: ProfilePatch = {};
  if (draft.enabled !== p.enabled) changes.enabled = draft.enabled;
  if (draft.original !== p.original_language)
    changes.original_language = draft.original;
  if (p.custom && draft.name.trim() !== p.name)
    changes.name = draft.name.trim();
  if (overlay) changes.overlay = overlay;
  const dirty = Object.keys(changes).length > 0;
  const nameMissing = p.custom && draft.name.trim() === "";

  const formats = scoring?.custom_formats ?? [];
  const shown = allFormats ? formats : formats.slice(0, 3);
  const noSnapshot =
    !detail.series?.ladder.length && !detail.movies?.ladder.length;

  const save = async () => {
    const r = await report(patch.mutateAsync({ key: p.key, patch: changes }), {
      done: `Saved ${draft.name.trim() || p.name}`,
    });
    if (r !== undefined) onClose();
  };

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-5 py-4">
        {declared && (
          <Note size="small">
            The Config File sets the Profiles, so nothing here can be changed.
            Change the file and restart Kestrel instead.
          </Note>
        )}
        {p.custom && (
          <Input
            size="small"
            label="Name"
            value={draft.name}
            disabled={declared}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
        {!!detail.movies?.ladder.length && !!detail.series?.ladder.length && (
          <Select
            size="small"
            label="Show for"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
            options={[
              { value: "series", label: "Series" },
              { value: "movies", label: "Movies" },
            ]}
          />
        )}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <h4 className="text-sm min-w-0 flex-1 font-semibold">
              Qualities, best first
            </h4>
            <Button
              size="tiny"
              variant="tertiary"
              disabled={declared || atTrash}
              onClick={reset}
            >
              Reset to TRaSH
            </Button>
          </div>
          {ladder.length > 0 ? (
            <Entity.List
              aria-label="Qualities"
              onReorder={declared ? undefined : move}
            >
              {ladder.map((q) => {
                const label = qualityLabel(q.name);
                const isCutoff = q.accepted && q.name === cutoff;
                const state = isCutoff
                  ? "cutoff"
                  : q.accepted
                    ? ""
                    : "not accepted";
                return (
                  <Entity
                    key={q.name}
                    reorderLabel={label}
                    // chrome-ok: Entity has no marker for the cutoff row; the tint is Kestrel's
                    className={isCutoff ? "bg-muted" : undefined}
                    left={
                      <Checkbox
                        checked={q.accepted}
                        aria-label={`Accept ${label}`}
                        disabled={declared}
                        onChange={() => toggle(q.name)}
                      />
                    }
                    right={
                      !phone &&
                      state && (
                        <span className="text-xs text-muted-foreground">
                          {state}
                        </span>
                      )
                    }
                  >
                    {/* On a phone the word goes under the name: beside it, it would cut the name. */}
                    <Entity.Content
                      fill
                      title={
                        <span
                          className={q.accepted ? "" : "text-muted-foreground"}
                        >
                          {label}
                        </span>
                      }
                      description={phone && state ? state : undefined}
                    />
                  </Entity>
                );
              })}
            </Entity.List>
          ) : (
            <p className="text-[13px]/4.5 text-muted-foreground">
              {noSnapshot
                ? "No TRaSH snapshot is active yet, so there are no qualities to show."
                : "This Profile has no qualities for that kind."}
            </p>
          )}
          <span className="sr-only" role="status" aria-live="polite">
            {live}
          </span>
          <span className="text-xs text-muted-foreground">
            Kestrel stops upgrading once a file reaches the cutoff and its
            Score.
          </span>
        </div>
        <div className="text-[13px]/4 flex flex-col gap-3">
          <Kv label="Enabled">
            <Toggle
              aria-label="Enabled"
              checked={draft.enabled}
              disabled={declared}
              onChange={(enabled) => set({ enabled })}
            />
          </Kv>
          <Kv label="Good enough at">
            <Select
              size="small"
              aria-label="Good enough at"
              value={cutoff}
              disabled={declared || ladder.length === 0}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  cutoff: { ...d.cutoff, [kind]: e.target.value },
                }))
              }
            >
              <option value="">No cutoff</option>
              {ladder
                .filter((q) => q.accepted)
                .map((q) => (
                  <option key={q.name} value={q.name}>
                    {qualityLabel(q.name)}
                  </option>
                ))}
            </Select>
          </Kv>
          <Kv label="Upgrade until Score">
            <Input
              size="small"
              aria-label="Upgrade until Score"
              inputMode="numeric"
              placeholder="No limit"
              className="w-32"
              value={draft.until}
              disabled={declared}
              onChange={(e) => set({ until: e.target.value })}
            />
          </Kv>
          <Kv label="Minimum Score">
            <Input
              size="small"
              aria-label="Minimum Score"
              inputMode="numeric"
              className="w-32"
              title={
                scoring ? `TRaSH has ${scoring.trash_min_score}` : undefined
              }
              value={draft.minScore}
              disabled={declared || ladder.length === 0}
              onChange={(e) => set({ minScore: e.target.value })}
            />
          </Kv>
          <Kv label="Size per episode">
            <SizeFields
              label="Size per episode"
              value={draft.episode}
              disabled={declared}
              onChange={(episode) => set({ episode })}
            />
          </Kv>
          <Kv label="Size per Movie">
            <SizeFields
              label="Size per Movie"
              value={draft.movie}
              disabled={declared}
              onChange={(movie) => set({ movie })}
            />
          </Kv>
          <Kv label="Audio">
            {p.language_rule !== "original" ? (
              <Select
                size="small"
                aria-label="Audio"
                value={draft.original}
                disabled={declared}
                onChange={(e) =>
                  set({
                    original: e.target.value as Profile["original_language"],
                  })
                }
                options={originalChoices}
              />
            ) : (
              <span>Title’s Original Language audio</span>
            )}
          </Kv>
        </div>
        <p className="text-xs -mt-3 text-muted-foreground">
          A Release outside the sizes is rejected, and you can still grab it. A
          file of the cutoff quality or better, with the Upgrade until Score, is
          not upgraded.
          {detail.below_cutoff > 0 &&
            ` ${plural(detail.below_cutoff, "file")} below the cutoff in this Profile.`}
        </p>
        <div className="flex flex-col gap-1.5">
          <h4 className="text-sm font-semibold">Custom Formats</h4>
          {formats.length === 0 ? (
            <p className="text-[13px]/4.5 text-muted-foreground">
              None scored.
            </p>
          ) : (
            <p className="text-[13px]/4.5 text-muted-foreground">
              From TRaSH · {formats.length} scored ·{" "}
              {shown.map((f) => `${f.name} ${scoreText(f.score)}`).join(" · ")}
              {formats.length > shown.length && " …"}{" "}
              {formats.length > 3 && (
                <Button
                  size="tiny"
                  variant="tertiary"
                  onClick={() => setAllFormats((a) => !a)}
                >
                  {allFormats ? "Show Fewer" : "Show All"}
                </Button>
              )}
            </p>
          )}
        </div>
        {invalid && (
          <Note variant="error" size="small">
            {invalid}
          </Note>
        )}
        {patch.isError && (
          <Note variant="error" size="small">
            {patch.error instanceof ApiError &&
            (patch.error.status === 422 || patch.error.status === 409)
              ? patch.error.message
              : "Could not save. Try again."}
          </Note>
        )}
        {p.custom && !declared && (
          <div className="flex items-center gap-3">
            <Button
              size="small"
              variant="secondary"
              disabled={detail.titles > 0}
              onClick={() => setDeleting(true)}
            >
              Delete Profile
            </Button>
            {detail.titles > 0 && (
              <span className="text-xs text-muted-foreground">
                {plural(detail.titles, "Title")} use it. Switch their Versions
                to another Profile first.
              </span>
            )}
          </div>
        )}
      </div>
      <Sheet.Footer>
        <span className="text-[13px]/4 min-w-0 flex-1 self-center text-muted-foreground">
          Saving rescores the files under it
        </span>
        <Button size="small" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="primary"
          disabled={
            declared || !dirty || !!invalid || nameMissing || patch.isPending
          }
          loading={patch.isPending}
          onClick={() => void save()}
        >
          Save
        </Button>
      </Sheet.Footer>
      <DestructiveActionModal
        open={deleting}
        title="Delete Profile"
        description={`Delete ${p.name}? Nothing uses it. The Profile it was copied from stays.`}
        confirmLabel="Delete Profile"
        loading={remove.isPending}
        onCancel={() => setDeleting(false)}
        onConfirm={() =>
          void report(remove.mutateAsync(p.key), {
            done: `Deleted ${p.name}`,
            failed: `Could not delete ${p.name}`,
          }).then((r) => {
            setDeleting(false);
            if (r !== undefined || remove.isSuccess) onClose();
          })
        }
      />
    </>
  );
}

/** A row of the sheet's settings: its name, then its control. */
function Kv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:items-center sm:gap-x-3">
      <span>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The smallest and largest size, in GB. */
function SizeFields({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: [string, string];
  disabled: boolean;
  onChange: (v: [string, string]) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Input
        size="small"
        aria-label={`${label}, smallest in GB`}
        placeholder="No minimum"
        inputMode="decimal"
        className="w-24"
        value={value[0]}
        disabled={disabled}
        onChange={(e) => onChange([e.target.value, value[1]])}
      />
      <span aria-hidden>–</span>
      <Input
        size="small"
        aria-label={`${label}, largest in GB`}
        placeholder="No maximum"
        inputMode="decimal"
        className="w-24"
        value={value[1]}
        disabled={disabled}
        onChange={(e) => onChange([value[0], e.target.value])}
      />
      <span className="text-[13px]/4 text-muted-foreground">GB</span>
    </div>
  );
}
