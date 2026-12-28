import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "bun:test";
import { ActionBar } from "./ActionBar";

function Ticked() {
  const [count, setCount] = useState(0);
  return (
    <>
      <button onClick={() => setCount(2)}>Tick</button>
      <ActionBar
        open={count > 0}
        selection={{
          count,
          total: 5,
          onSelectAll: () => setCount(5),
          onClear: () => setCount(0),
        }}
      />
    </>
  );
}

describe("ActionBar", () => {
  it("announces the count, leaves focus where it was on opening and gives it back on closing", async () => {
    render(<Ticked />);
    const tick = screen.getByRole("button", { name: "Tick" });
    await userEvent.click(tick);
    expect(tick).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("2 selected");
    await userEvent.click(
      screen.getByRole("button", { name: "Clear Selection" }),
    );
    expect(
      screen.queryByRole("button", { name: "Clear Selection" }),
    ).not.toBeInTheDocument();
    expect(tick).toHaveFocus();
  });
});
