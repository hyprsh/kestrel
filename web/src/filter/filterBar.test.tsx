import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "bun:test";
import { FilterBar } from "./FilterBar";
import { kindQualifier } from "./qualifiers";

function Bar({ start = "" }: { start?: string }) {
  const [q, setQ] = useState(start);
  return (
    <FilterBar
      id="f"
      label="Filter things"
      value={q}
      onChange={setQ}
      qualifiers={[kindQualifier()]}
    />
  );
}

describe("FilterBar", () => {
  it("shows a Clear Filter button only while the field has text, and clearing keeps focus in the field", async () => {
    render(<Bar />);
    const field = screen.getByRole("combobox", { name: "Filter things" });
    expect(
      screen.queryByRole("button", { name: "Clear Filter" }),
    ).not.toBeInTheDocument();
    await userEvent.type(field, "kind:movie alien");
    await userEvent.click(screen.getByRole("button", { name: "Clear Filter" }));
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: "Clear Filter" }),
    ).not.toBeInTheDocument();
  });

  it("clears a field with text on Escape and stays in it", async () => {
    render(<Bar start="alien" />);
    const field = screen.getByRole("combobox", { name: "Filter things" });
    field.focus();
    await userEvent.keyboard("{Escape}");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
  });
});

describe("FilterBar suggestions", () => {
  it("completes a qualifier and then its value", async () => {
    render(<Bar />);
    const field = screen.getByRole("combobox", { name: "Filter things" });
    await userEvent.type(field, "ki{Enter}mo{Tab}");
    expect(field).toHaveValue("kind:movie");
    expect(field).toHaveFocus();
  });
});

describe("FilterBar list", () => {
  const field = () => screen.getByRole("combobox", { name: "Filter things" });

  it("keeps focus in the field on a press anywhere in the list, its padding included", async () => {
    render(<Bar />);
    await userEvent.type(field(), "ki");
    const padding = (
      await screen.findByRole("listbox", { name: "Suggestions" })
    ).parentElement!;
    expect(fireEvent.mouseDown(padding)).toBe(false);
  });

  it("scrolls the highlighted suggestion into view when the list opens again", async () => {
    const seen: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      seen.push(this.textContent ?? "");
    };
    try {
      render(<Bar start="kind:" />);
      await userEvent.click(field());
      await userEvent.keyboard("{ArrowDown}{Escape}");
      field().blur();
      seen.length = 0;
      await userEvent.click(field());
      await waitFor(() => expect(seen).toContain("series"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
