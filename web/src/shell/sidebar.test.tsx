import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";
import { App } from "../App";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const original = window.matchMedia;
const width = (px: number) => {
  window.matchMedia = ((query: string) => ({
    matches: px <= Number(/max-width: ([\d.]+)px/.exec(query)?.[1] ?? 0),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
};
afterEach(() => {
  window.matchMedia = original;
});

describe("the desktop sidebar", () => {
  it("keeps the fold choice on a wide window", async () => {
    width(1440);
    const first = renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Collapse sidebar" }),
    );
    first.unmount();
    renderApp();
    expect(
      await screen.findByRole("button", { name: "Expand sidebar" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("starts folded below 1024px, whatever was chosen wider", async () => {
    localStorage.setItem("kestrel.sidebar", "open");
    width(820);
    renderApp();
    expect(
      await screen.findByRole("button", { name: "Expand sidebar" }),
    ).toBeInTheDocument();
  });

  it("goes to the Overview from the Kestrel mark", async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Kestrel" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Overview" }),
    ).toBeInTheDocument();
  });
});
