// The Original Offer of a Version on the Title page: a Release with the Title's Original Language only is
// waiting for the admin, who can accept it here or in Needs attention.
import { Languages } from "lucide-react";
import {
  offerUnits,
  useAcceptOffer,
  useDismissOffer,
  type OriginalOffer,
} from "../api/offers";
import { useReport } from "../toasts";
import { useSlotNames } from "./slots";
import { Button } from "../components/Button";

/** A slim row under its Version (`row` makes it a row of the Versions list): the offer in words, Accept and, while it is open, Dismiss. */
export function OriginalOfferNote({ offer }: { offer: OriginalOffer }) {
  const accept = useAcceptOffer();
  const dismiss = useDismissOffer();
  const report = useReport();
  const slots = useSlotNames();
  const units = offerUnits(offer);
  const busy = accept.isPending || dismiss.isPending;
  // The first Release is the one to show: its name and Score.
  const [release] = offer.releases;
  const version = { titleId: offer.title_id, resolution: offer.resolution };
  return (
    <div
      className="text-[13px]/4 flex min-w-0 flex-1 items-center gap-3"
      title={release?.name}
    >
      <Languages
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1">
        {`${offer.resolution === "hd" ? "An" : "A"} ${slots.name(offer.resolution)} release in the original language only is available${units ? `: ${units}` : ""}${release ? ` · Score ${release.score}` : ""}${offer.dismissed ? " · Dismissed" : ""}`}
      </span>
      <Button
        variant="secondary"
        size="small"
        disabled={busy}
        onClick={() =>
          void report(accept.mutateAsync(version), {
            done: "Original accepted",
            failed: "Could not accept the original",
          })
        }
      >
        Accept
      </Button>
      {!offer.dismissed && (
        <Button
          variant="tertiary"
          size="small"
          disabled={busy}
          onClick={() =>
            void report(dismiss.mutateAsync(version), {
              done: "Original dismissed",
              failed: "Could not dismiss the original",
            })
          }
        >
          Dismiss
        </Button>
      )}
    </div>
  );
}
