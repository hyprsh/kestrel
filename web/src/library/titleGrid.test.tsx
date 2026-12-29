import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { createRef } from "react";
import type { TitleRow } from "../api/queries";
import { gridLayout, TitleGrid } from "./TitleGrid";

const row = (id: number): TitleRow =>
  ({
    id,
    title: `Title ${id}`,
    kind: "movie",
    year: 2000,
    has_poster: false,
    monitored: true,
    size: 0,
    versions: { hd: null, uhd: null },
    wanted_episodes: { wanted: 0, long_missing: 0, seasons: [] },
  }) as unknown as TitleRow;

const rows = Array.from({ length: 3000 }, (_, i) => row(i + 1));

// jsdom has no layout: the scroller is 1000 x 600 px (six cards to a row) and a row of cards 300 px.
let width = 1000;
let watchers: (() => void)[] = [];
const resize = () => watchers.forEach((on) => on());
const scrolls = vi.fn();
beforeEach(() => {
  width = 1000;
  watchers = [];
  scrolls.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private on: () => void) {}
      // The grid and the virtualizer each watch the scroller.
      observe(el: Element) {
        if (el === listRef.current) watchers.push(this.on);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(scrolls);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height =
        this.getAttribute("role") === "listbox" || this.tagName === "UL"
          ? 0
          : this.hasAttribute("data-index")
            ? 300
            : 600;
      return {
        width,
        height,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-index") ? 300 : 600;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    () => width,
  );
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(
    () => width,
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const client = new QueryClient();
const listRef = createRef<HTMLDivElement>();
const layout = { current: gridLayout() };
const grid = (index: number) => (
  <QueryClientProvider client={client}>
    <TitleGrid
      rows={rows}
      index={index}
      loading={false}
      grabs={new Map()}
      now={Date.now()}
      selection={{ count: 0, has: () => false } as never}
      listRef={listRef}
      onPick={() => {}}
      layout={layout}
      scrollMemory={{ current: 0 }}
    />
  </QueryClientProvider>
);

describe("the desktop's grid of thousands of Titles", () => {
  it("draws only the rows in view and a few around them", () => {
    render(grid(0));
    const drawn = screen.getAllByRole("option");
    expect(drawn.length).toBeGreaterThan(6);
    expect(drawn.length).toBeLessThan(60);
    expect(layout.current.columns).toBe(6);
  });

  it("follows the cursor along a row that is not drawn", () => {
    const { rerender } = render(grid(0));
    rerender(grid(1200));
    scrolls.mockClear();
    rerender(grid(1201));
    expect(scrolls).toHaveBeenCalled();
  });

  it("stays where it was scrolled to when the number of cards in a row changes", () => {
    const { rerender } = render(grid(0));
    rerender(grid(1200));
    scrolls.mockClear();
    width = 600;
    act(() => resize());
    expect(layout.current.columns).toBe(3);
    expect(scrolls).not.toHaveBeenCalled();
  });
});
