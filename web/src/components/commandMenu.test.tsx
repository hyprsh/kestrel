import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { createRef } from "react";
import {
  CommandMenu,
  CommandMenuInput,
  CommandMenuItem,
  CommandMenuList,
} from "./CommandMenu";

const open = (onClose = mock()) => {
  render(
    <CommandMenu
      label="Commands"
      query=""
      onQueryChange={() => {}}
      onClose={onClose}
      inputRef={createRef<HTMLInputElement>()}
    >
      <CommandMenuInput />
      <div>rows</div>
    </CommandMenu>,
  );
  return onClose;
};

describe("CommandMenu on a phone", () => {
  const real = Object.getOwnPropertyDescriptor(window, "visualViewport");
  afterEach(() => {
    mock.restore();
    if (real) Object.defineProperty(window, "visualViewport", real);
    else delete (window as { visualViewport?: unknown }).visualViewport;
  });

  it("closes on Back, rather than staying over the page it went back to", () => {
    const onClose = open();
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /** Opens the menu on an 800px screen, then shows `view` of it. */
  const showing = (view: {
    height: number;
    offsetTop: number;
    scale: number;
  }) => {
    const viewport = Object.assign(new EventTarget(), {
      height: 800,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
    open();
    Object.assign(viewport, view);
    act(() => void viewport.dispatchEvent(new Event("resize")));
    const { style } = screen.getByRole("dialog", { name: "Commands" });
    return [
      style.getPropertyValue("--covered-top"),
      style.getPropertyValue("--covered-bottom"),
    ];
  };

  it("keeps its content clear of what the on-screen keyboard covers", () => {
    expect(showing({ height: 420, offsetTop: 30, scale: 1 })).toEqual([
      "30px",
      "350px",
    ]);
  });

  it("leaves a pinch zoom alone", () => {
    expect(showing({ height: 400, offsetTop: 100, scale: 2 })).toEqual([
      "0px",
      "0px",
    ]);
  });

  it("closes the keyboard on a swipe over the rows, which iOS would otherwise scroll the page behind", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
    // iOS has scrolled the page by the keyboard's height, so nothing reads as covered below.
    viewport.offsetTop = 400;
    open();
    const field = screen.getByRole("combobox");
    expect(field).toHaveFocus();
    // Not prevented while a finger is on the field itself: that moves the caret.
    fireEvent.touchStart(field);
    expect(fireEvent.touchMove(field)).toBe(true);
    expect(field).toHaveFocus();
    fireEvent.touchStart(screen.getByText("rows"));
    expect(fireEvent.touchMove(screen.getByText("rows"))).toBe(false);
    // Focus stays in the dialog, so a hardware keyboard's Escape still works.
    expect(screen.getByRole("dialog", { name: "Commands" })).toHaveFocus();
  });

  it("keeps the keyboard up for a tap that moves a little", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
    open();
    const rows = screen.getByText("rows");
    fireEvent.touchStart(rows, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchMove(rows, { touches: [{ clientX: 103, clientY: 205 }] });
    expect(screen.getByRole("combobox")).toHaveFocus();
    fireEvent.touchMove(rows, { touches: [{ clientX: 103, clientY: 220 }] });
    expect(screen.getByRole("combobox")).not.toHaveFocus();
  });

  // iOS sends no click after a held move, so the menu makes it, and holds the touchend so that no second one can follow.
  it("opens the row under a tap that moved a little, once, and not after a swipe", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
    const picked = mock();
    render(
      <CommandMenu
        label="Commands"
        query=""
        onQueryChange={mock()}
        onClose={mock()}
        inputRef={createRef()}
      >
        <CommandMenuInput />
        <CommandMenuList>
          <CommandMenuItem keepOpen onSelect={picked}>
            Alien
          </CommandMenuItem>
        </CommandMenuList>
      </CommandMenu>,
    );
    const row = screen.getByText("Alien");
    const gesture = (...ys: number[]) => {
      fireEvent.touchStart(row, { touches: [{ clientX: 100, clientY: 200 }] });
      for (const clientY of ys)
        fireEvent.touchMove(row, { touches: [{ clientX: 100, clientY }] });
      return fireEvent.touchEnd(row);
    };
    expect(gesture()).toBe(true);
    expect(picked).toHaveBeenCalledTimes(0);
    expect(gesture(202)).toBe(false);
    expect(picked).toHaveBeenCalledTimes(1);
    expect(gesture(230, 201)).toBe(true);
    // A second finger still down: the first one lifting is no tap.
    act(() => screen.getByRole("combobox").focus());
    fireEvent.touchStart(row, { touches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchMove(row, { touches: [{ clientX: 100, clientY: 202 }] });
    expect(
      fireEvent.touchEnd(row, { touches: [{ clientX: 40, clientY: 40 }] }),
    ).toBe(true);
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it("takes the whole screen back once the field loses focus, whatever height iOS still reports", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800);
    open();
    const { style } = screen.getByRole("dialog", { name: "Commands" });
    expect(style.getPropertyValue("--covered-bottom")).toBe("400px");
    act(() => screen.getByRole("combobox").blur());
    expect(style.getPropertyValue("--covered-bottom")).toBe("0px");
  });

  it("leaves a swipe alone once the field has lost focus, though iOS still reports the shorter height", () => {
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      offsetTop: 0,
      scale: 1,
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: viewport,
    });
    spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
    open();
    act(() => screen.getByRole("combobox").blur());
    fireEvent.touchStart(screen.getByText("rows"));
    expect(fireEvent.touchMove(screen.getByText("rows"))).toBe(true);
  });

  it("leaves a swipe alone while nothing is covered", () => {
    open();
    fireEvent.touchStart(screen.getByText("rows"));
    expect(fireEvent.touchMove(screen.getByText("rows"))).toBe(true);
    expect(screen.getByRole("combobox")).toHaveFocus();
  });
});

it("shows Close on a phone on its side, where there is no backdrop to tap", () => {
  const real = window.matchMedia;
  window.matchMedia = ((q: string) => ({
    matches: q === "(height <= 500px)",
  })) as typeof window.matchMedia;
  render(
    <CommandMenu
      label="Commands"
      query=""
      onQueryChange={() => {}}
      onClose={() => {}}
      inputRef={createRef<HTMLInputElement>()}
    >
      <CommandMenuInput hideClose />
    </CommandMenu>,
  );
  window.matchMedia = real;
  expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
});

describe("the cursor", () => {
  // The caller's render brings the menu's own with it, so the menu looks at the rows before its observer does.
  const menu = (query: string, rows: [name: string, disabled?: boolean][]) => (
    <CommandMenu
      label="Commands"
      query={query}
      onQueryChange={() => {}}
      onClose={() => {}}
      inputRef={createRef<HTMLInputElement>()}
    >
      <CommandMenuInput />
      <CommandMenuList>
        {rows.map(([name, disabled]) => (
          <CommandMenuItem key={name} disabled={disabled} onSelect={() => {}}>
            {name}
          </CommandMenuItem>
        ))}
      </CommandMenuList>
    </CommandMenu>
  );
  const cursor = () =>
    screen.getByRole("option", { selected: true }).textContent;
  const down = () =>
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });

  it("stays on its row when others become choosable in the menu's own render", () => {
    const { rerender } = render(menu("", [["A"], ["B", true], ["C"]]));
    down();
    expect(cursor()).toBe("C");
    rerender(menu("", [["A"], ["B"], ["C"]]));
    expect(cursor()).toBe("C");
  });

  it("stays on the first row when one above it becomes choosable", () => {
    const { rerender } = render(menu("", [["A", true], ["B"]]));
    expect(cursor()).toBe("B");
    rerender(menu("", [["A"], ["B"]]));
    expect(cursor()).toBe("B");
  });

  it("stays on the row it was moved to when rows arrive", () => {
    const { rerender } = render(menu("", [["A"], ["B"]]));
    down();
    rerender(menu("", [["New"], ["A"], ["B"]]));
    expect(cursor()).toBe("B");
  });

  it("starts at the first row of other rows, and of the answer to a new text", () => {
    const { rerender } = render(menu("", [["A"], ["B"]]));
    down();
    rerender(menu("", [["C"], ["D"]]));
    expect(cursor()).toBe("C");
    down();
    rerender(menu("d", [["C"], ["D"]]));
    expect(cursor()).toBe("C");
    // The answer comes after the text, and can still hold the row the cursor is on.
    rerender(menu("d", [["D"], ["C"]]));
    expect(cursor()).toBe("D");
  });
});
