// chrome: domain-visual
// What a Movie adds to its Title page: its Versions as cards, two to a row (one to a row on a phone), one per Slot. A card says the Slot
// with its Profile, what the Version holds (the file's quality and audio, or the download or Wanted state), the file's name (the release
// being fetched, or the last search) in mono, then its main action, the size and the ⋯ menu. An Original Offer is a tag on the card.
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Profile, TitleDetail } from "../api/queries";
import { plural } from "../format";
import { usePhone } from "../responsive";
import { span, useNow } from "../time";
import { dotState, stateName, type SlotDotState } from "../ui/slotState";
import { size } from "./bits";
import { baseName } from "./cellDetail";
import { useEpisodeView } from "./episodeView";
import { DeleteFile } from "./DeleteFiles";
import { audioFormat, qualityLine, qualityName } from "./media";
import { AddVersion } from "./ManageVersion";
import { MovieFileDetails } from "./MovieFileDetails";
import { resolutionKeys, useSlotNames, slotVersions } from "./slots";
import type { ManualSearchTarget } from "./TitleDetail";
import { useTitleDownloads, type SlotDownloads } from "./TitleDownloads";
import { OriginalOfferTag, ReportTag } from "./VersionCards";
import { VersionActions, type Version } from "./VersionActions";
import { cutoffText, lastSearchText, nextSearchText } from "./WantedLine";
import { Button } from "../components/Button";

/** Whole days since an instant (0 when there is none). */
const days = (since: string | null, now: number) =>
  since
    ? Math.max(0, Math.floor((now - new Date(since).getTime()) / 86_400_000))
    : 0;

/** A Slot's state in a line: "Have · BluRay 1080p", "Downloading 40% · 13 min left", "Wanted 12 days · next search in 4 h". */
function stateLine(
  v: Version,
  dl: SlotDownloads | null,
  now: number,
): { text: string; tone: string; state: SlotDotState | null } {
  const state = dl ? "downloading" : dotState(v.state, v.long_missing);
  if (dl) {
    const text = `Downloading${dl.pct !== null ? ` ${dl.pct}%` : ""}${dl.eta !== null ? ` · ${span(dl.eta * 1000)} left` : ""}`;
    return {
      text,
      tone: "text-blue-700 dark:text-blue-400",
      state: "downloading",
    };
  }
  // A misfit is still there while its Version is Wanted.
  if (v.file && v.state !== "wanted")
    return {
      text: `Have${v.file.quality ? ` · ${qualityName(v.file.quality)}` : ""}`,
      tone: "",
      state: "filled",
    };
  if (state === "wanted" || state === "long_missing") {
    const d = days(v.wanted_since, now);
    const what = state === "long_missing" ? "Long Missing" : "Wanted";
    const text = `${what}${d >= 1 ? ` ${plural(d, "day")}` : ""}${v.next_search_at ? ` · ${nextSearchText(v.next_search_at, now)}` : ""}`;
    return {
      text,
      tone:
        state === "long_missing"
          ? "text-destructive"
          : "text-amber-700 dark:text-amber-400",
      state,
    };
  }
  const text = state ? stateName[state] : "No Version";
  return { text, tone: "text-muted-foreground", state };
}

export function MovieSection({
  title,
  profiles,
  profileName,
  onManualSearch,
}: {
  title: TitleDetail;
  profiles: Profile[];
  profileName: (key: string) => string;
  onManualSearch: (t: ManualSearchTarget) => void;
}) {
  const downloads = useTitleDownloads(title.id);
  const now = useNow();
  const versions = slotVersions(title);
  const at = useEpisodeView(title.id).slot;
  const cards = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (at)
      cards.current
        ?.querySelector(`#version-${CSS.escape(at)}`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [at, title.id]);
  const [adding, setAdding] = useState(false);
  const free = slotVersions(title).length < resolutionKeys.length; // a Slot is left without a Version
  if (versions.length === 0) return null;
  return (
    <section aria-label="Versions" className="mt-6 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold tracking-tight flex-1">
          Versions
        </h3>
        {free && (
          <Button
            variant="tertiary"
            size="small"
            prefix={<Plus aria-hidden className="size-4" />}
            onClick={() => setAdding(true)}
          >
            Add Version
          </Button>
        )}
      </div>
      <div
        ref={cards}
        role="list"
        aria-label="Versions"
        className="grid grid-cols-2 items-stretch gap-4 max-sm:grid-cols-1 max-sm:gap-2.5"
      >
        {versions.map((v) => (
          <VersionCard
            key={v.id}
            {...{ title, profiles, profileName, onManualSearch }}
            version={v}
            downloads={downloads.slot(v.slot)}
            now={now}
            marked={at === v.slot}
          />
        ))}
      </div>
      {adding && (
        <AddVersion
          title={title}
          profiles={profiles}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
}

function VersionCard({
  title,
  profiles,
  profileName,
  onManualSearch,
  version: v,
  downloads,
  now,
  marked,
}: {
  title: TitleDetail;
  profiles: Profile[];
  profileName: (key: string) => string;
  onManualSearch: (t: ManualSearchTarget) => void;
  version: Version;
  downloads: SlotDownloads | null;
  now: number;
  marked: boolean;
}) {
  const phone = usePhone();
  const slots = useSlotNames();
  const name = slots.name(v.slot);
  const line = stateLine(v, downloads, now);
  const f = v.file;
  const grab = downloads?.items[0];
  const total = grab
    ? downloads!.items.reduce((n, i) => n + i.bytes_total, 0)
    : 0;
  const sizeText = f ? size(f.size) : total > 0 ? size(total) : "—";
  // What the Version holds: the file's quality and audio (else the state), over the file's name (the release being fetched, or the last search).
  const summary = f
    ? [qualityLine(f, false), audioFormat(f)].filter(Boolean).join(" · ") ||
      line.text
    : line.text;
  const fileName = f
    ? baseName(f.path)
    : grab
      ? grab.release_name
      : (lastSearchText(v, now) ?? "No file yet");
  const misfit = !!f && v.state === "wanted"; // the file's facts come first, then what is Wanted
  const note = misfit ? line.text : downloads ? null : cutoffText(v);
  const [deleting, setDeleting] = useState(false);
  const [details, setDetails] = useState(false);
  return (
    <article
      role="listitem"
      aria-label={name}
      id={`version-${v.slot}`}
      data-current={marked ? "" : undefined}
      className={`flex min-w-0 flex-col gap-3 rounded-lg p-4 ring-1 ring-foreground/10 max-sm:gap-2.5 max-sm:p-3.5 ${marked ? "ring-2 ring-blue-600" : ""}`}
    >
      <span className="flex items-baseline gap-2">
        <span className="text-base font-semibold tracking-tight">{name}</span>
        <span className="text-[13px]/4 min-w-0 flex-1 truncate text-muted-foreground">
          {profileName(v.profile_key)}
        </span>
        <OriginalOfferTag titleId={title.id} version={v} />
        <ReportTag version={v} />
        {phone && (
          <span className="text-[13px]/4 text-muted-foreground tabular-nums">
            {sizeText}
          </span>
        )}
      </span>
      <span
        className={`text-sm max-sm:text-[13px]/4 ${misfit ? "" : line.tone}`}
      >
        {summary}
        {note && (
          <span
            className={`block text-[13px]/4 ${misfit ? line.tone : "text-muted-foreground"}`}
          >
            {note}
          </span>
        )}
      </span>
      {!phone && (
        <span
          title={f?.path ?? grab?.release_name ?? fileName}
          className={`truncate text-muted-foreground ${f || grab ? "font-mono text-xs" : "text-[13px]/4"}`}
        >
          {fileName}
        </span>
      )}
      <div className="mt-auto">
        <VersionActions
          {...{ title, profiles, profileName, onManualSearch }}
          version={v}
          downloads={downloads}
          phone={phone}
          onFileDetails={() => setDetails(true)}
          onDeleteFiles={() => setDeleting(true)}
          trailing={
            phone ? undefined : (
              <span className="text-[13px]/4 text-muted-foreground tabular-nums">
                {sizeText}
              </span>
            )
          }
        />
      </div>
      <DeleteFile
        version={{ titleId: title.id, resolution: v.slot }}
        file={v.file}
        asking={deleting}
        onClose={() => setDeleting(false)}
      />
      {details && f && (
        <MovieFileDetails
          name={name}
          file={f}
          onClose={() => setDetails(false)}
        />
      )}
    </article>
  );
}
