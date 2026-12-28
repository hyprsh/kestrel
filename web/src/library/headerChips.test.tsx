import { describe, expect, it } from "bun:test";
import { dayName } from "./TitleBadges";
import { monitoringChip } from "./KestrelChips";
import type { TitleDetail } from "../api/queries";

const now = new Date("2026-11-02T12:00:00").getTime();

describe("the Kestrel chips of a Title header", () => {
  it("adds the year to a release date outside the current year only", () => {
    expect(dayName("2026-11-07", now)).toBe("Sat, Nov 7");
    expect(dayName("2019-11-07", now)).toBe("Thu, Nov 7, 2019");
    expect(dayName("2027-01-15", now)).toBe("Fri, Jan 15, 2027");
  });

  it("says Monitored or Not monitored", () => {
    const movie = (monitored: boolean) =>
      ({ kind: "movie", monitored }) as TitleDetail;
    expect(monitoringChip(movie(false))).toBe("Not monitored");
    expect(monitoringChip(movie(true))).toBe("Monitored");
  });
});
