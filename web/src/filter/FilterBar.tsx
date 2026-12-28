// The filter field of a list screen. The query text is the only state.
import type { KeyboardEvent } from "react";
import { QueryInput } from "../components/QueryInput";
import type { Facet } from "./qualifiers";

export function FilterBar({
  id,
  label,
  value,
  onChange,
  qualifiers,
  placeholder,
  shortcut,
  onKeyDown,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  qualifiers: readonly Facet[];
  placeholder?: string;
  /** One key that focuses the field from anywhere on the page; the field shows it as a key cap while it is empty. */
  shortcut?: string;
  /** Keys the field leaves alone (it owns the arrows, Enter, Tab and Escape while suggestions are open); preventDefault keeps Enter and Escape from leaving the field. */
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <QueryInput
      id={id}
      aria-label={label}
      placeholder={placeholder}
      shortcut={shortcut}
      value={value}
      onChange={onChange}
      qualifiers={qualifiers}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented) return;
        // Escape clears a field with text and stays in it; in an empty one it leaves the field, as before.
        if (e.key === "Escape" && value !== "") {
          e.preventDefault();
          onChange("");
        } else if (e.key === "Escape" || e.key === "Enter")
          e.currentTarget.blur();
      }}
    />
  );
}
