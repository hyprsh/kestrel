// Original Offers: Releases with the Title's Original Language only that a Profile set to offer holds back.
// GET /original-offers, and POST .../versions/{resolution}/original-offer/accept and /dismiss.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { acceptOffer, dismissOffer, listOffers } from "@contract/acquire.ts";
import type { getAttention } from "@contract/health.ts";
import type { Reply } from "@contract/route.ts";
import type { Resolution } from "../library/slots";
import { call } from "./v2";

export type OriginalOffer = Reply<typeof listOffers>["items"][number];
/** Needs attention's group. */
export type OriginalsAvailable = Reply<typeof getAttention>["originals"];

/** The Version an offer is for. */
type OfferedVersion = { titleId: number; resolution: Resolution };

/** A Title's open offers. Under the `titles` key, so what refetches the Title refetches them. */
export function useTitleOffers(titleId: number) {
  return useQuery({
    queryKey: ["titles", titleId, "offers"],
    queryFn: async () =>
      (await call(listOffers, { query: { title_id: titleId } })).items,
  });
}

function useOfferAction(route: typeof acceptOffer | typeof dismissOffer) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ titleId, resolution }: OfferedVersion) => {
      await call(route as typeof dismissOffer, {
        params: { id: titleId, resolution },
      });
    },
    onSettled: () => qc.invalidateQueries(),
  });
}

/** Accept grabs every Release the offer lists, the same as "Grab anyway". */
export const useAcceptOffer = () => useOfferAction(acceptOffer);

/** Dismiss keeps waiting for a Primary-Language Release until a better original comes. */
export const useDismissOffer = () => useOfferAction(dismissOffer);

/** What an offer holds, in a few words: the episodes and packs of a Series, nothing for a Movie. */
export function offerUnits(o: {
  releases: readonly {
    season: number | null;
    pack: boolean;
    episodes: readonly (number | { number: number })[];
  }[];
}): string | null {
  const parts: string[] = [];
  for (const r of o.releases) {
    if (r.season === null) continue;
    const s = String(r.season).padStart(2, "0");
    if (r.pack) parts.push(`S${s} pack`);
    else
      for (const e of r.episodes)
        parts.push(
          `S${s}E${String(typeof e === "number" ? e : e.number).padStart(2, "0")}`,
        );
  }
  return parts.length ? parts.join(", ") : null;
}
