import { describe, expect, it } from "bun:test";
import { eventKinds } from "@contract/events.ts";
import { kindLabels, logQualifiers } from "./filter";
import { kindNames } from "./sentence";

describe("the kinds the Log records", () => {
  it("has a name for the opened event and a Filter menu entry for every kind", () => {
    for (const kind of eventKinds) {
      expect(kindNames[kind], `kindNames has no ${kind}`).toBeTruthy();
      expect(kindLabels[kind], `the Filter menu has no ${kind}`).toBeTruthy();
    }
    expect(Object.keys(kindLabels).sort()).toEqual([...eventKinds].sort());
  });

  it("offers the same kinds to the menu and to kind: completion", () => {
    const kind = logQualifiers(kindLabels, []).find((f) => f.name === "kind");
    expect(
      Object.keys(kindLabels).every((k) => kind?.values?.includes(k)),
    ).toBe(true);
  });
});
