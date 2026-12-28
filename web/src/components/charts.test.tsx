import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { BarList } from "./BarList";
import { ColumnChart } from "./ColumnChart";

const series = [
  { key: "a", label: "Imported" },
  { key: "b", label: "Failed" },
];
const data = Array.from({ length: 13 }, (_, i) => ({
  label: `W${i}`,
  values: { a: 3, b: 1 },
}));

describe("ColumnChart with columns too narrow to hit", () => {
  const RealResizeObserver = globalThis.ResizeObserver;
  afterEach(() => {
    globalThis.ResizeObserver = RealResizeObserver;
    mock.restore();
  });

  function narrow(onOpen = mock()) {
    spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(260);
    globalThis.ResizeObserver = class {
      constructor(private cb: () => void) {}
      observe = () => this.cb();
      unobserve = () => {};
      disconnect = () => {};
    } as unknown as typeof ResizeObserver;
    render(
      <ColumnChart
        series={series}
        data={data}
        height={100}
        aria-label="Grabs"
        onOpen={onOpen}
      />,
    );
    return { plot: screen.getByRole("group", { name: "Grabs" }), onOpen };
  }

  it("does not open on the click of the tap that pinned the tooltip", () => {
    const { plot, onOpen } = narrow();
    const at = {
      clientX: 50,
      clientY: 40,
      pointerType: "touch",
      pointerId: 1,
      button: 0,
    };
    fireEvent.pointerDown(plot, at);
    fireEvent.pointerUp(plot, at);
    const pinned = screen.getByRole("group", { name: /^W\d+$/ });
    fireEvent.click(pinned.querySelector('button[aria-label^="Open"]')!, at);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(pinned.querySelector('button[aria-label^="Open"]')!, at);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("gives focus back to the column when Escape closes the tooltip it was in", async () => {
    const { plot } = narrow();
    const at = {
      clientX: 50,
      clientY: 40,
      pointerType: "mouse",
      pointerId: 1,
      button: 0,
    };
    fireEvent.pointerDown(plot, at);
    fireEvent.pointerUp(plot, at);
    const column = document.activeElement as HTMLElement;
    screen
      .getByRole("group", { name: /^W\d+$/ })
      .querySelector("button")!
      .focus();
    await userEvent.keyboard("{Escape}");
    expect(column).toHaveFocus();
  });
});

describe("BarList as a table", () => {
  const items = [
    { label: "A very long indexer name", value: 3, columns: { hit: "81%" } },
  ];

  it("leaves a click that ends a text selection alone, and titles the cut-off name", () => {
    const onOpen = mock();
    render(
      <BarList
        items={items}
        columns={[{ key: "hit", label: "Hit" }]}
        unit="imported"
        aria-label="Indexers"
        onOpen={onOpen}
      />,
    );
    const cell = screen.getByRole("cell", { name: "81%" });
    window.getSelection()!.selectAllChildren(cell);
    fireEvent.click(cell);
    expect(onOpen).not.toHaveBeenCalled();
    window.getSelection()!.removeAllRanges();
    fireEvent.click(cell);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "A very long indexer name" }),
    ).toHaveAttribute("title", "A very long indexer name");
  });
});
