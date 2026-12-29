import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import { App } from "../App";

const loaded = vi.hoisted(() => ({ log: 0, health: 0 }));
vi.mock("../log/Log", async (importOriginal) => {
  loaded.log++;
  return importOriginal();
});
vi.mock("../health/Health", async (importOriginal) => {
  loaded.health++;
  return importOriginal();
});

describe("fetching a screen ahead of the click", () => {
  it("fetches a screen's chunk when its More item is pointed at, before it is clicked", async () => {
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: /^More/ }));
    const log = await screen.findByRole("menuitem", { name: "Log" });
    expect(loaded.log).toBe(0);

    await userEvent.hover(log);

    await vi.waitFor(() => expect(loaded.log).toBe(1));
    expect(
      screen.queryByRole("heading", { level: 1, name: "Log" }),
    ).not.toBeInTheDocument();
  });

  it("does so for Health, whose item carries the health line too", async () => {
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: /^More/ }));
    const health = await screen.findByRole("menuitem", { name: "Health" });
    await vi.waitFor(() => expect(health).toHaveAccessibleDescription());

    await userEvent.hover(health);

    await vi.waitFor(() => expect(loaded.health).toBe(1));
  });
});
