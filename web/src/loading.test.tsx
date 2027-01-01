import { listRequests } from "@contract/requests.ts";
import { listQueue } from "@contract/acquire.ts";
import { listTitles, listUpcoming } from "@contract/library.ts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it } from "bun:test";
import { App } from "./App";
import { Poster } from "./poster";
import { DraftProvider } from "./settings/draft";
import { DisplayRows } from "./settings/GeneralRows";
import { ProviderKeysForm } from "./metadata/ProviderKeys";
import { Requests } from "./requests/Requests";
import { fakeLibrary, row } from "./test/library";
import { rawRequest, request } from "./test/requests";
import { server } from "./test/server";
import { display as displaySettings, metadata } from "@contract/settings.ts";
import { settingsDefaults } from "./test/settings";
import { on } from "./test/v2";

const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });
const renderApp = () => render(<App client={client()} />);
const inClient = (ui: ReactNode) =>
  render(<QueryClientProvider client={client()}>{ui}</QueryClientProvider>);

/** A response that waits until `release` is called. */
function held() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { gate, release: () => act(async () => release()) };
}

describe("the Library while its Titles load", () => {
  it("shows Skeleton rows and no empty state, then the Titles", async () => {
    const titles = held();
    fakeLibrary([row(1, "Paddington", "Paddington"), row(2, "Heat", "Heat")]);
    server.use(
      on(listTitles, async ({ response }) => {
        await titles.gate;
        return response(200).json({
          items: [row(1, "Paddington", "Paddington"), row(2, "Heat", "Heat")],
          next_cursor: null,
        });
      }),
    );
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );

    const list = await screen.findByRole("listbox", { name: /library/i });
    expect(list).toHaveAttribute("aria-busy", "true");
    expect(within(list).queryAllByRole("option")).toHaveLength(0);
    expect(
      list.querySelectorAll('[aria-hidden="true"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText("Nothing here yet")).not.toBeInTheDocument();
    expect(screen.queryByText("No Title matches.")).not.toBeInTheDocument();

    await titles.release();

    expect(
      await within(list).findByRole("option", { name: /paddington/i }),
    ).toBeInTheDocument();
    expect(list).not.toHaveAttribute("aria-busy");
  });
});

describe("the Title pane while the Library list loads", () => {
  it("shows a Skeleton of the page in place of a blank pane, then the Title", async () => {
    const titles = held();
    fakeLibrary([row(1, "Paddington", "Paddington")]);
    server.use(
      on(listTitles, async ({ response }) => {
        await titles.gate;
        return response(200).json({
          items: [row(1, "Paddington", "Paddington")],
          next_cursor: null,
        });
      }),
    );
    // A Title's own address, reached before the list is in.
    history.replaceState(null, "", "/library/1");
    renderApp();

    const pane = await waitFor(() => {
      const busy = screen
        .getAllByRole("status")
        .map((s) => s.closest("section"))
        .find((s) => s?.getAttribute("aria-busy") === "true");
      expect(busy).toBeTruthy();
      return busy!;
    });
    expect(
      pane!.querySelectorAll('[aria-hidden="true"]').length,
    ).toBeGreaterThan(0);

    await titles.release();
    expect(
      await screen.findByRole("region", { name: /paddington/i }),
    ).toBeInTheDocument();
    expect(pane).not.toBeInTheDocument();
  });
});

describe("the Overview while its sections load", () => {
  it("keeps the section headings, shows Skeleton rows and no empty line, then the rows", async () => {
    const queue = held();
    server.use(
      on(listQueue, async ({ response }) => {
        await queue.gate;
        return response(200).json({ items: [], stalled: [] });
      }),
    );
    renderApp();

    const section = await screen.findByRole("region", { name: "Downloading" });
    expect(section.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(
      within(section).queryByText("Nothing downloading"),
    ).not.toBeInTheDocument();

    await queue.release();

    expect(
      await within(section).findByText("Nothing downloading"),
    ).toBeInTheDocument();
    expect(section.querySelector('[aria-busy="true"]')).not.toBeInTheDocument();
  });

  it("shows no empty line in Coming this week before its data arrives", async () => {
    server.use(
      on(listUpcoming, async ({ response }) => {
        await delay("infinite");
        return response(200).json({
          from: "2026-10-01",
          to: "2026-10-07",
          items: [],
          undated: [],
        });
      }),
    );
    renderApp();

    const coming = await screen.findByRole("region", {
      name: /coming this week/i,
    });
    expect(coming.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(
      screen.queryByText("Nothing is due in the next 7 days."),
    ).not.toBeInTheDocument();
  });
});

describe("Requests while they load", () => {
  it('shows Skeleton rows and no "No Request matches.", then the rows', async () => {
    const list = held();
    server.use(
      on(listRequests, async ({ response }) => {
        await list.gate;
        return response(200).json({
          items: [rawRequest(request())],
          next_cursor: null,
          total: 1,
        });
      }),
    );
    inClient(
      <Requests
        query=""
        onQuery={() => {}}
        requestId={null}
        onCloseRequest={() => {}}
        onOpenTitle={() => {}}
      />,
    );

    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();
    expect(screen.queryByText("No Request matches.")).not.toBeInTheDocument();

    await list.release();

    expect(
      await screen.findByRole("list", { name: "Requests" }),
    ).toBeInTheDocument();
    expect(
      document.querySelector('[aria-busy="true"]'),
    ).not.toBeInTheDocument();
  });
});

describe("a Settings section while its settings load", () => {
  it("shows label and control Skeletons, announced once, then the form", async () => {
    const settings = held();
    server.use(
      on(metadata.get, async ({ response }) => {
        await settings.gate;
        return response(200).json(settingsDefaults().metadata);
      }),
    );
    inClient(<ProviderKeysForm />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByLabelText("TMDB API key")).not.toBeInTheDocument();

    await settings.release();

    expect(await screen.findByLabelText("TMDB API key")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows the Skeleton in Display too, then its settings", async () => {
    const settings = held();
    server.use(
      on(displaySettings.get, async ({ response }) => {
        await settings.gate;
        return response(200).json(settingsDefaults().display);
      }),
    );
    inClient(
      <DraftProvider>
        <DisplayRows />
      </DraftProvider>,
    );

    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(screen.queryByLabelText("Season order")).not.toBeInTheDocument();

    await settings.release();

    expect(await screen.findByLabelText("Season order")).toBeInTheDocument();
    expect(screen.queryByText("Loading")).not.toBeInTheDocument();
  });
});

describe("a poster while its image loads", () => {
  it("holds a Skeleton in the frame until the load event, then shows the image", () => {
    const { container } = render(
      <Poster src="/p.jpg" alt="Paddington poster" size="md" />,
    );
    const frame = container.querySelector("[data-poster]")!;
    expect(frame).toHaveAttribute("data-loading");

    fireEvent.load(
      within(frame as HTMLElement).getByRole("img", {
        name: "Paddington poster",
      }),
    );

    expect(frame).not.toHaveAttribute("data-loading");
  });

  it("shows its icon, not a broken image, when the image cannot be loaded, and tries another one", () => {
    const poster = (src: string) => (
      <Poster
        src={src}
        alt="Cover"
        size="md"
        icon={<svg data-testid="disc" />}
      />
    );
    const { container, rerender } = render(poster("/gone.jpg"));
    expect(screen.queryByTestId("disc")).not.toBeInTheDocument();

    fireEvent.error(screen.getByRole("img", { name: "Cover" }));

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-poster]")).not.toHaveAttribute(
      "data-loading",
    );
    expect(screen.getByTestId("disc")).toBeInTheDocument();

    rerender(poster("/there.jpg"));
    expect(container.querySelector("img")).toHaveAttribute("src", "/there.jpg");
  });

  it("draws no Skeleton for a Title without a poster", () => {
    const { container } = render(<Poster src={null} size="md" />);
    expect(container.querySelector("[data-poster]")).not.toHaveAttribute(
      "data-loading",
    );
  });
});
