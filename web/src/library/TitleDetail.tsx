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
import { ChevronLeft } from "lucide-react";
import { Button } from "../components/Button";
import { TitleCorner } from "../layout/TitleHeader";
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
 * A Title's page: its poster, name and facts with its search button and menu, then a Movie's Versions, or a Series' season of episodes
 * and its Versions. On a wide screen Back to the Library is above, and the poster has a column of its own with the button under it.
 * A phone starts with a small poster beside the name and facts, and has Back and the menu in its header bar.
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
      {!phone && (
        <div className="mx-auto mb-4 w-full max-w-6xl">
          <Button
            variant="tertiary"
            aria-label="Back to Library"
            className="-ml-3"
            prefix={<ChevronLeft aria-hidden className="size-4" />}
            onClick={onEscape}
          >
            Library
          </Button>
        </div>
      )}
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
    <div className="mx-auto flex w-full max-w-6xl flex-col" aria-hidden>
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
          <Skeleton width={208} height={312} />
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
  // "HD 54 of 56", "4K 50 of 56": what a Series has of what is out, per Version.
  const counts =
    title.kind === "series"
      ? slotVersions(title).flatMap((v) => {
          const c = v.coverage;
          const out = c ? c.episodes + c.unmonitored : 0;
          return c && out > 0
            ? [`${slots.name(v.slot)} ${c.filled} of ${out}`]
            : [];
        })
      : [];
  const name = (
    <h1
      className={`font-semibold tracking-tight min-w-0 ${phone ? "text-2xl text-balance" : "text-3xl"} ${muted ? "text-muted-foreground" : ""}`}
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
      size="fill"
    />
  );
  const sections = (
    <>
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
    </>
  );
  return (
    <TitleActions
      title={title}
      profiles={profiles.data ?? []}
      profileName={profileName}
      onManualSearch={onManualSearch}
    >
      {(search, menu) =>
        phone ? (
          // No container on a phone: in some browsers it would hold the floating "…" menu, and nothing there asks its width.
          <div>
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
                {counts.length > 0 && (
                  <div className="text-sm text-muted-foreground">
                    {counts.join(" · ")}
                  </div>
                )}
                <MonitorButton title={title} short />
              </div>
            </div>
            <div className="mt-4 flex flex-col gap-3">
              {search}
              {/* The menu sits in the header, across from Back. */}
              <TitleCorner>{menu}</TitleCorner>
              {primary}
              {about}
            </div>
            {sections}
          </div>
        ) : (
          <div className="mx-auto grid w-full max-w-6xl grid-cols-[13rem_minmax(0,1fr)] items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
            <div className="flex flex-col items-center gap-3">
              <span
                data-muted={muted ? "" : undefined}
                className={`w-full ${dimmed}`}
              >
                {poster}
              </span>
              {search}
              <MonitorButton title={title} />
              {counts.length > 0 && (
                <div className="self-start text-sm text-muted-foreground">
                  {counts.map((c) => (
                    <div key={c}>{c}</div>
                  ))}
                </div>
              )}
            </div>
            <div className="@container flex min-w-0 flex-col gap-2">
              <div className="flex items-start justify-between gap-3">
                {name}
                {menu}
              </div>
              {primary}
              {facts}
              {about}
              {sections}
            </div>
          </div>
        )
      }
    </TitleActions>
  );
}

/** 106 minutes as "1 h 46 min". */
function runtime(minutes: number | null): string | null {
  if (!minutes) return null;
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`
    : `${minutes} min`;
}
