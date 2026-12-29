// chrome: domain-visual
// A Series' Seasons and Versions: the season shown with its episodes (SeasonHead.tsx, EpisodeRows.tsx), then, as on a Movie's page,
// a card per Version (at most four, in Slot order) in a grid of two per row (one on a phone), with Add Version below them while a
// Slot is free.
import { Plus } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Profile, TitleDetail } from "../api/queries";
import { useNow } from "../time";
import { AddVersion } from "./ManageVersion";
import {
  resolutionKeys,
  slotVersions,
  type SlotInfo,
  type TitleVersion,
} from "./slots";
import { useTitleDownloads } from "./TitleDownloads";
import type { ManualSearchTarget } from "./TitleDetail";
import { VersionCard } from "./VersionCards";
import { Button } from "../components/Button";

type Version = TitleVersion;

export function VersionTable({
  title,
  slots,
  profiles,
  profileName,
  onManualSearch,
  episodeCount,
  marked,
  filter,
  children,
}: {
  title: TitleDetail;
  /** The Title's Slots in Slot order. */
  slots: SlotInfo[];
  profiles: Profile[];
  profileName: (key: string) => string;
  onManualSearch: (target: ManualSearchTarget) => void;
  episodeCount: number;
  /** The Slot the page was opened at (`?slot=`): its card is scrolled to and ringed. */
  marked: string | null;
  /** The controls above the episodes: the season and the filter. */
  filter: ReactNode;
  /** The season shown, or a note while there is none. */
  children: ReactNode;
}) {
  const now = useNow();
  const downloads = useTitleDownloads(title.id);
  const [adding, setAdding] = useState(false);
  const versions = slots.flatMap((s) =>
    slotVersions(title).filter((v) => v.slot === s.key),
  );
  const free = versions.length < resolutionKeys.length; // a Slot is left without a Version
  const card = { title, profiles, profileName, onManualSearch };

  const cardsRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (marked)
      cardsRef.current
        ?.querySelector(`#version-${CSS.escape(marked)}`)
        ?.scrollIntoView?.({ block: "nearest" });
    // Again once the episodes are in: they come first and push the cards down.
  }, [marked, title.id, episodeCount]);

  const cardsSection = (
    <section
      ref={cardsRef}
      aria-label="Versions"
      className="flex flex-col gap-3"
    >
      <h3 className="text-base font-semibold tracking-tight">Versions</h3>
      <div
        role="list"
        aria-label="Versions"
        className="grid grid-cols-2 items-stretch gap-4 max-sm:grid-cols-1 max-sm:gap-2.5"
      >
        {versions.map((v: Version) => (
          <VersionCard
            key={v.id}
            {...card}
            version={v}
            downloads={downloads.slot(v.slot)}
            now={now}
            marked={marked === v.slot}
          />
        ))}
      </div>
      {free && (
        <div>
          <Button
            variant="tertiary"
            size="small"
            prefix={<Plus aria-hidden className="size-4" />}
            onClick={() => setAdding(true)}
          >
            Add Version
          </Button>
        </div>
      )}
      {adding && (
        <AddVersion
          title={title}
          profiles={profiles}
          onClose={() => setAdding(false)}
        />
      )}
    </section>
  );
  return (
    <>
      <section aria-label="Seasons" className="flex min-w-0 flex-col gap-3">
        <h3 className="sr-only">Seasons</h3>
        {filter}
        <div
          role="table"
          aria-label="Seasons"
          className="rounded-lg ring-1 ring-foreground/10"
        >
          {children}
        </div>
      </section>
      {cardsSection}
    </>
  );
}
