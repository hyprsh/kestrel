// The seed's Grab of Paddington in Peru: bun test scripts/demo
import { describe, expect, it } from "bun:test";
import { type Call, grabBluRay } from "./grab.ts";

/** A server whose Grab fails with each of `failures` in turn, then works. */
function fake(failures: string[]) {
  const calls: string[] = [];
  const call = (async (method: string) => {
    calls.push(method);
    if (method === "GET")
      return {
        items: [
          {
            id: "r",
            name: "Paddington.in.Peru.1080p.BluRay.x264-DEMO",
            fits: "this_version",
          },
        ],
      };
    const failure = failures.shift();
    if (failure) throw new Error(failure);
    return { grab_id: 1 };
  }) as Call;
  return { call, calls };
}

describe("grabBluRay", () => {
  it("searches again once when the Release has expired", async () => {
    const { call, calls } = fake(["409 release_expired"]);
    await grabBluRay(call, 1);
    expect(calls).toEqual(["GET", "POST", "GET", "POST"]);
  });

  it("takes a Grab the search already made", async () => {
    const { call } = fake([
      "409 An active Grab of this Version already fetches that release",
    ]);
    await grabBluRay(call, 1);
  });

  it("stops the seed on a second expiry and on any other failure", async () => {
    await expect(
      grabBluRay(fake(["release_expired", "release_expired"]).call, 1),
    ).rejects.toThrow("after searching again");
    await expect(grabBluRay(fake(["500 boom"]).call, 1)).rejects.toThrow(
      "Paddington in Peru's Blu-ray): 500 boom",
    );
  });
});
