import { Entity } from "../components/Entity";
import { Note } from "../components/Note";
import { forwardRef, type ReactNode } from "react";
import {
  useProfiles,
  useTitle,
  type EpisodeScope,
  type TitleDetail as Detail,
  type TitleRow,
} from "../api/queries";
import { TitlePoster } from "../poster";
import { plural } from "../format";
import { usePhone } from "../responsive";
import { rated, Ratings } from "./Ratings";
import { SeriesSection } from "./SeriesSection";
import { MovieSection } from "./MovieSection";
import { TitleHistory } from "./TitleHistory";
import { TitleActions } from "./TitleActions";
import { MonitorButton } from "./MonitorButton";
import { slotVersions, useSlotNames } from "./slots";
import { TitleBadges } from "./TitleBadges";
import { Skeleton } from "../components/Skeleton";

/**
 * A Title's page: its header with its search button and menu, its Versions, and a Series' episodes (beside the Versions where the page is wide).
 * It takes the width it is given. On a phone it starts with a small poster beside the name and facts, and the episodes come before the Versions.
 */
export const TitleDetail = forwardRef<
  HTMLElement,
  {
    row: TitleRow;
    onEscape: () => void;
    onManualSearch: (search: ManualSearchTarget) => void;
  }
>(function TitleDetail({ row, onEscape, onManualSearch }, ref) {
  const { data, isError } = useTitle(row.id);
  const phone = usePhone();
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={row.title}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onEscape();
        }
      }}
      className="min-w-0 flex-1 overflow-auto dock-clear p-4 outline-none max-sm:pt-[calc(env(safe-area-inset-top)+4.25rem)] sm:px-8 sm:py-6"
    >
      {/* A phone's skeleton has no name, so until the page is drawn it is said here. */}
      {phone && !data && <h1 className="sr-only">{row.title}</h1>}
      {isError ? (
        <Note variant="error" size="small">
          Could not load this Title.
        </Note>
      ) : data ? (
        <Body title={data} onManualSearch={onManualSearch} />
      ) : (
        <>
          <p role="status" className="sr-only">
            Loading
          </p>
          <TitleSkeleton />
        </>
      )}
    </section>
  );
});

/**
 * What the Title page will hold, sized like it: the header (poster, name, meta, a line of text), the Versions card and the
 * Seasons' rows (a Movie's page is shorter, which the real page replaces it with). Silent: the page announces loading itself.
 */
function TitleSkeleton() {
  const phone = usePhone();
  return (
    <div className="@container flex flex-col" aria-hidden>
      {phone ? (
        <div className="flex items-center gap-4">
          <Skeleton width={96} height={144} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton width="60%" height={28} />
            <Skeleton width="40%" height={20} />
          </div>
        </div>
      ) : (
        <div className="flex gap-5">
          <Skeleton width={88} height={132} />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton width="40%" height={32} />
            <Skeleton width="25%" height={20} />
            <Skeleton width="50%" height={24} />
            <Skeleton height={60} />
          </div>
        </div>
      )}
      <div className="mt-6 max-sm:order-last">
        <Skeleton width={72} height={20} />
        {/* chrome-ok: the skeleton of the Version and Season cards, framed as they are */}
        <div className="mt-2 overflow-hidden rounded-md ring-1 ring-foreground/10">
          <Entity.List>
            {[0, 1].map((i) => (
              <Entity key={i} left={<Skeleton width={16} height={16} />}>
                <Entity.Content
                  fill
                  title={<Skeleton width={120} height={16} />}
                  description={<Skeleton width="60%" height={14} />}
                />
              </Entity>
            ))}
          </Entity.List>
        </div>
      </div>
      <div className="mt-6">
        <Skeleton width={72} height={20} />
        {/* chrome-ok: the skeleton of the Version and Season cards, framed as they are */}
        <div className="mt-2 overflow-hidden rounded-md ring-1 ring-foreground/10">
          <Entity.List>
            {[0, 1, 2, 3].map((i) => (
              <Entity key={i} left={<Skeleton width={16} height={16} />}>
                <Entity.Content
                  fill
                  title={
                    <Skeleton width={`${28 + ((i * 9) % 20)}%`} height={16} />
                  }
                  description={<Skeleton height={8} />}
                />
              </Entity>
            ))}
          </Entity.List>
        </div>
      </div>
    </div>
  );
}

/** The Title pane while the Library list, which names the Title, is still on its way. */
export function TitlePending({ underBar = false }: { underBar?: boolean }) {
  return (
    <section
      aria-busy="true"
      className={`min-w-0 flex-1 overflow-auto dock-clear p-4 sm:px-8 sm:py-6 ${underBar ? "pt-[calc(env(safe-area-inset-top)+4.25rem)]" : ""}`}
    >
      <p role="status" className="sr-only">
        Loading
      </p>
      <TitleSkeleton />
    </section>
  );
}

/** TheTVDB's status as the meta line says it: "Ended", "Continuing", "Upcoming". */
const statusWord = (status: string) =>
  status.charAt(0).toUpperCase() + status.slice(1);

/** The Version a manual search is opened for, of a Series maybe narrowed to a season or episodes. */
export type ManualSearchTarget = {
  versionId: number;
  slot: string;
  profileName: string;
  scope?: { body: EpisodeScope; label: string; code: string | null };
};

function Body({
  title,
  onManualSearch,
}: {
  title: Detail;
  onManualSearch: (search: ManualSearchTarget) => void;
}) {
  const phone = usePhone();
  const profiles = useProfiles();
  const slots = useSlotNames();
  const names = new Map((profiles.data ?? []).map((p) => [p.key, p.name]));
  const profileName = (key: string) => names.get(key) ?? key;
  const seasons = title.seasons.filter((s) => s.number > 0).length;
  const meta: ReactNode[] = [
    title.year,
    title.kind === "series"
      ? seasons > 0
        ? plural(seasons, "season")
        : null
      : runtime(title.runtime_minutes),
    title.kind === "series" && title.series_status
      ? statusWord(title.series_status)
      : null,
    title.certification,
    rated(title.ratings) ? <Ratings ratings={title.ratings} compact /> : null,
    title.kind === "movie" && title.original_language
      ? `Original ${title.original_language.toUpperCase()}`
      : null,
  ].filter((m) => m !== null && m !== "");

  const muted = title.kind === "movie" && !title.monitored;
  const dimmed = muted ? "opacity-70 grayscale" : "";
  // "HD 54 of 56 · 4K 50 of 56": what a Series has of what is out, per Version.
  const counts =
    title.kind === "series"
      ? slotVersions(title)
          .flatMap((v) => {
            const c = v.coverage;
            const out = c ? c.episodes + c.unmonitored : 0;
            return c && out > 0
              ? [`${slots.name(v.slot)} ${c.filled} of ${out}`]
              : [];
          })
          .join(" · ")
      : "";
  const name = (
    <h1
      className={`font-semibold tracking-tight min-w-0 ${phone ? "text-2xl text-balance" : "text-3xl flex-1 basis-48"} ${muted ? "text-muted-foreground" : ""}`}
    >
      {title.title}
    </h1>
  );
  const facts = (
    <div className="text-sm flex flex-wrap items-center gap-x-1.5 gap-y-1 text-muted-foreground">
      {meta.map((m, i) => (
        <span key={i}>{i < meta.length - 1 ? <>{m}&nbsp;·</> : m}</span>
      ))}
    </div>
  );
  const actions = (
    <TitleActions
      title={title}
      profiles={profiles.data ?? []}
      profileName={profileName}
      onManualSearch={onManualSearch}
    />
  );
  const primary = title.primary_title !== title.title && (
    <div className="text-sm text-muted-foreground">{title.primary_title}</div>
  );
  const about = (
    <>
      {title.overview && (
        <p className="text-sm line-clamp-2 max-w-prose text-muted-foreground">
          {title.overview}
        </p>
      )}
      <TitleBadges
        title={title}
        profileName={profileName}
        onManualSearch={onManualSearch}
      />
    </>
  );
  const poster = (
    <TitlePoster
      id={title.id}
      hasPoster={title.has_poster}
      alt={`${title.title} poster`}
      size={phone ? "fill" : "title"}
    />
  );
  return (
    // No container on a phone: in some browsers it would hold the floating "…" menu, and nothing there asks its width.
    <div className={phone ? undefined : "@container"}>
      {phone ? (
        <>
          <div className="flex items-center gap-4">
            <span
              data-muted={muted ? "" : undefined}
              className={`w-24 shrink-0 ${dimmed}`}
            >
              {poster}
            </span>
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              {name}
              {facts}
              {counts && (
                <div className="text-sm text-muted-foreground">{counts}</div>
              )}
              <MonitorButton title={title} short />
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-3">
            {actions}
            {primary}
            {about}
          </div>
        </>
      ) : (
        <div className="flex gap-5">
          <span
            data-muted={muted ? "" : undefined}
            className={`shrink-0 self-start ${dimmed}`}
          >
            {poster}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {name}
              {actions}
            </div>
            {primary}
            {facts}
            {about}
          </div>
        </div>
      )}

      {title.kind === "series" ? (
        <SeriesSection
          title={title}
          profiles={profiles.data ?? []}
          profileName={profileName}
          onManualSearch={onManualSearch}
        />
      ) : (
        <MovieSection
          title={title}
          profiles={profiles.data ?? []}
          profileName={profileName}
          onManualSearch={onManualSearch}
        />
      )}
      <TitleHistory title={title} />
    </div>
  );
}

/** 106 minutes as "1 h 46 min". */
function runtime(minutes: number | null): string | null {
  if (!minutes) return null;
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`
    : `${minutes} min`;
}
