// One Request as the Overview's Recent requests and the Requests screen draw it: the Title,
// who asked through what and when, the seasons asked for, and where each Slot stands.
import { Entity } from "../components/Entity";
import { stackedRow, stackedRight } from "../layout/RowList";
import type { Request } from "../api/requests";
import type { RowNav } from "../keys";
import { useOpenPlace } from "../place";
import { ago, useNow } from "../time";
import { Poster, TitlePoster, type PosterSize } from "../poster";
import { sourceName } from "./source";
import { RequestSlots, requestStatus } from "./RequestSlots";
import { useQueue } from "../api/queue";
import { useSlotNames } from "../library/slots";
import { reasons, seasonsText } from "./status";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";

/** A Request's row; clicking it, or Enter on it, opens the Title when there is one. */
/** `posterSize` is `sm` on the Requests screen; the Overview's rows are `md`, like its Downloading now rows. */
export function RequestRow({
  request: r,
  nav,
  onOpenTitle,
  posterSize = "sm",
}: {
  request: Request;
  nav: RowNav;
  onOpenTitle: (id: number) => void;
  posterSize?: PosterSize;
}) {
  const now = useNow();
  const queue = useQueue().data ?? [];
  const slots = useSlotNames();
  const openPlace = useOpenPlace();
  const reason =
    r.outcome === "rejected" && r.reject_reason
      ? reasons[r.reject_reason]
      : null;
  const select = () => {
    nav.onSelect();
    if (r.title_id != null) onOpenTitle(r.title_id);
  };
  return (
    <Entity
      as="button"
      current={nav.index === nav.sel}
      data-nav={`${nav.scope}-${nav.index}`}
      onClick={select}
      className={stackedRow}
      rightClassName={stackedRight}
      left={
        r.title_id != null ? (
          <TitlePoster
            id={r.title_id}
            hasPoster={r.has_poster}
            size={posterSize}
          />
        ) : (
          <Poster src={null} size={posterSize} />
        )
      }
      right={
        reason ? (
          <>
            <Badge variant="red" contrast="low" size="sm">
              Rejected
            </Badge>
            <span className="text-xs">{reason.text}</span>
            {reason.fix && (
              <Button
                variant="tertiary"
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  openPlace(reason.fix!.path);
                }}
              >
                {reason.fix.label}
              </Button>
            )}
          </>
        ) : (
          <RequestSlots request={r} />
        )
      }
    >
      <Entity.Content
        fill
        title={
          <>
            {r.title ?? "Unknown title"}
            {r.seasons.length > 0 && (
              <span className="font-normal text-muted-foreground">
                {" "}
                · {seasonsText(r.seasons)}
              </span>
            )}
          </>
        }
        description={[
          `${r.requester.name} via ${sourceName(r.source)}`,
          ago(r.created_at, now),
          reason ? null : requestStatus(r, queue, slots),
        ]
          .filter(Boolean)
          .join(" · ")}
      />
    </Entity>
  );
}
