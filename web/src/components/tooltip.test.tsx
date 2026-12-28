import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { Tooltip } from "./Tooltip";

const tap = (el: Element) => {
  fireEvent.pointerDown(el, { pointerType: "touch" });
  fireEvent.click(el);
};

describe("Tooltip on touch", () => {
  it("opens on a tap where it says more than the name", () => {
    render(
      <Tooltip text="Stops after this file">
        <button type="button">Cutoff</button>
      </Tooltip>,
    );
    tap(screen.getByRole("button", { name: "Cutoff" }));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("stays shut on a tap where it only repeats the name, so it does not linger over what the tap opened", () => {
    render(
      <Tooltip text="Search or Add" describe={false}>
        <button type="button" aria-label="Search or Add" />
      </Tooltip>,
    );
    tap(screen.getByRole("button", { name: "Search or Add" }));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
