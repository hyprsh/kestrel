import { describe, expect, it } from "bun:test";
import { gridOf } from "./tableGrid";

describe("gridOf", () => {
  it("gives a wide screen the name column, 104 px per Version and the menu column", () => {
    expect(gridOf(2).style.gridTemplateColumns).toBe(
      "minmax(0,1fr) repeat(2, 104px) 56px",
    );
  });
  it("leaves out the Version columns of a Title with none", () => {
    expect(gridOf(0).style.gridTemplateColumns).toBe("minmax(0,1fr) 56px");
  });
});
