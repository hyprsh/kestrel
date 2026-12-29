import { listQueue } from "@contract/acquire.ts";
import { on } from "../test/v2";
import { listRecentlyAdded, listUpcoming } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import type { Reply } from "@contract/route.ts";
import { dayString } from "../api/upcoming";
import { queueItem, rawQueueItem } from "../test/queue";
import { server } from "../test/server";
import { getAttention } from "@contract/health.ts";

type Recent = Reply<typeof listRecentlyAdded>["items"][number];

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const recent = (over: Partial<Recent>): Recent => ({
  title_id: 7,
  title: "Paddington",
  year: 2014,
  kind: "movie",
  has_poster: false,
  resolution: "hd",
  release_name: "Paddington.2014.1080p.BluRay-GRP",
  score: 250,
  score_delta: null,
  files: 1,
  is_upgrade: false,
  imported_at: "2026-10-17T12:00:00Z",
  ...over,
});

describe("Overview rows", () => {
  it("moves one selection with j through Happening now (Needs attention, Downloading), Coming this week and Recently added, in reading order", async () => {
    server.use(
      on(getAttention, ({ response }) =>
        response(200).json({
          count: 1,
          severity: "warning",
          rows: [
            {
              id: "health-2",
              severity: "warning",
              kind: "exdev",
              subject: {
                title_id: null,
                version_id: null,
                grab_id: null,
                plugin_instance_id: null,
              },
              message: "Imports copy instead of moving",
              since: "2026-10-18T09:30:00Z",
              count: 1,
              actions: [],
            },
          ],
          long_missing: { count: 0, items: [] },
          originals: { count: 0, items: [] },
        }),
      ),
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [
            rawQueueItem(
              queueItem({
                title: "Heat",
                release_name: "Heat.1995-GRP",
                year: 1995,
              }),
            ),
          ],
          stalled: [],
        }),
      ),
      on(listUpcoming, ({ response }) =>
        response(200).json({
          from: dayString(),
          to: dayString(6),
          items: [
            {
              date: dayString(1),
              kind: "movie",
              title_id: 9,
              title: "Dune",
              year: 2021,
              has_poster: false,
              network: null,
              overview: "",
              monitored: true,
              released: true,
              versions: { hd: null, uhd: null },
              release: {
                type: "digital",
                searchable_from: null,
                searchable: true,
                dates: [],
              },
              episode: null,
            },
          ],
          undated: [],
        }),
      ),
      on(listRecentlyAdded, ({ response }) =>
        response(200).json({ items: [recent({})], total: 1 }),
      ),
    );
    renderApp();
    await screen.findByText("Imports copy instead of moving");
    await screen.findByText("Dune");
    await screen.findByText("Paddington");

    const current = () => document.querySelector('[aria-current="true"]');
    expect(current()).toHaveTextContent("Imports copy instead of moving");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Heat");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Dune");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Paddington");
    await userEvent.keyboard("j");
    expect(current()).toHaveTextContent("Paddington"); // the last one
  });
});
