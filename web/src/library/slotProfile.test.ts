import { describe, expect, it } from "bun:test";
import { profileName, slotProfile } from "./slotProfile";

describe("slotProfile", () => {
  it("names the Slot and then the Profile", () => {
    expect(slotProfile("HD", "Any")).toBe("HD · Any");
  });
  it("leaves the Profile out when its name is the Slot label, ignoring case", () => {
    expect(slotProfile("4K", "4K")).toBe("4K");
    expect(slotProfile("4K", "4k")).toBe("4K");
    expect(slotProfile("HD", "4K")).toBe("HD · 4K");
  });
});

describe("profileName", () => {
  it("falls back to the key while the names load or when the Profile is gone", () => {
    expect(profileName(new Map([["hd-primary", "HD"]]), "hd-primary")).toBe(
      "HD",
    );
    expect(profileName(new Map(), "hd-primary")).toBe("hd-primary");
  });
});
