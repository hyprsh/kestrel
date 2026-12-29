import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { createRef } from "react";
import { TitleGrid } from "./TitleGrid";
import { TitleRows } from "./TitleRows";
import type { TitleRow } from "../api/queries";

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
const props = {
  loading: false,
  grabs: new Map(),
  now: Date.now(),
  selection: { count: 0 } as never,
  ticks: false,
  phone: false,
  onPick: () => {},
};

// jsdom has no layout: every element is 100 px tall and the scroller 600 px, which a browser would measure.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const height =
        this.getAttribute("role") === "listbox" || this.tagName === "UL"
          ? 0
          : this.hasAttribute("data-index")
            ? 100
            : 600;
      return {
        width: 400,
        height,
        top: 0,
        left: 0,
        right: 400,
        bottom: height,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      };
    },
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-index") ? 100 : 600;
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
});
afterEach(() => vi.restoreAllMocks());

describe("the Library list of thousands of Titles", () => {
  it("draws only the rows in view and a few around them, with the rest as margin", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TitleRows
          {...props}
          rows={rows}
          index={0}
          listRef={createRef<HTMLDivElement>()}
        />
      </QueryClientProvider>,
    );
    const drawn = screen.getAllByRole("option");
    expect(drawn.length).toBeGreaterThan(5);
    expect(drawn.length).toBeLessThan(40);
    expect(drawn[0]).toHaveAttribute("id", "title-1");
    expect(drawn[drawn.length - 1].style.marginBottom).not.toBe("");
  });
});

describe("the phone's grid of thousands of Titles", () => {
  it("draws the posters in view once scrolled far down", async () => {
    // The posters' box sits under the rows skipped above it, as far as the scroller has moved.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        const scroller = this.closest("[role=listbox]")?.parentElement;
        const top = this.hasAttribute("data-posters")
          ? (parseFloat(this.style.marginTop) || 0) - scroller!.scrollTop
          : 0;
        const height = this.hasAttribute("data-index") ? 100 : 600;
        return new DOMRect(0, top, 400, height);
      },
    );
    const listRef = createRef<HTMLDivElement>();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TitleGrid
          {...props}
          rows={rows}
          index={0}
          listRef={listRef}
          scrollMemory={{ current: 0 }}
        />
      </QueryClientProvider>,
    );
    await act(async () => {
      listRef.current!.scrollTop = 20_000;
      listRef.current!.dispatchEvent(new Event("scroll"));
    });
    const drawn = screen.getAllByRole("option");
    expect(drawn.length).toBeLessThan(90);
    expect(Number(drawn[0].id.slice("title-".length))).toBeGreaterThan(100);
  });
});
