import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeQueue, queueItem } from "../test/queue";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

describe("Downloading beside Coming this week", () => {
  it("shows the two side by side in one grid", async () => {
    renderApp();
    const left = await screen.findByRole("region", { name: "Downloading" });
    const right = screen.getByRole("region", { name: /^Coming this week/ });

    expect(left.parentElement).toBe(right.parentElement);
  });

  it("says so in each card when there is nothing", async () => {
    renderApp();

    expect(
      await within(
        await screen.findByRole("region", { name: "Downloading" }),
      ).findByText("Nothing downloading"),
    ).toBeInTheDocument();
    expect(
      await within(
        screen.getByRole("region", { name: /^Coming this week/ }),
      ).findByText("Nothing is due in the next 7 days."),
    ).toBeInTheDocument();
  });

  it("adds the speed of the Grabs up in the Downloading header", async () => {
    fakeQueue([
      queueItem({ grab_id: 1, bytes_per_second: 20_000_000 }),
      queueItem({ grab_id: 2, bytes_per_second: 8_000_000 }),
    ]);
    renderApp();

    const left = await screen.findByRole("region", { name: "Downloading" });
    await within(left).findAllByRole("listitem");
    expect(left).toHaveTextContent("28 MB/s");
  });
});
