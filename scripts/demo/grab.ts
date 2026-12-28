// Search by hand and grab the Blu-ray, as a user would.
import type { Reply } from "../../server/src/api/contract/route.ts";
import type {
  grabRelease,
  listReleases,
} from "../../server/src/api/contract/acquire.ts";

export type Call = <T>(
  method: string,
  path: string,
  body?: unknown,
) => Promise<T>;

/**
 * A Release can drop out of the search results or off the indexer before the Grab (release_expired): search again and retry
 * once. A Grab the search already made ("already fetches that release") is what this wants anyway. Any other failure, or a second
 * release_expired, stops the seed naming this step.
 */
export async function grabBluRay(call: Call, titleId: number): Promise<void> {
  const step = "the Grab downloading (Paddington in Peru's Blu-ray)";
  const version = `/titles/${titleId}/versions/hd`;
  for (let attempt = 1; ; attempt++) {
    const found = await call<Reply<typeof listReleases>>(
      "GET",
      `${version}/releases`,
    );
    const pick = found.items.find(
      (r) => r.fits === "this_version" && r.name.includes("BluRay.x264"),
    );
    if (!pick)
      throw new Error(`${step}: no Blu-ray Release fits in the search results`);
    try {
      await call<Reply<typeof grabRelease>>(
        "POST",
        `${version}/releases/${pick.id}/grab`,
        {},
      );
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("already fetches that release")) return;
      if (message.includes("release_expired") && attempt === 1) continue;
      throw new Error(
        `${step}: ${message}${attempt === 2 ? " (after searching again)" : ""}`,
      );
    }
  }
}
