import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeLibrary, row } from "../test/library";
import { server } from "../test/server";
import { getAttention } from "@contract/health.ts";
import { on } from "../test/v2";
import type { Reply } from "@contract/route.ts";

type Attention = Reply<typeof getAttention>;

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const warning: Attention["rows"][number] = {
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
};

/** Seven Versions Long Missing on the server, and two of them in the Library. */
function fakeLongMissing(rows: Attention["rows"] = []) {
  const long_missing: Attention["long_missing"] = {
    count: 7,
    items: [
      {
        title_id: 3,
        title: "Ancient Film",
        version_id: 31,
        resolution: "hd",
        profile_key: "hd-primary",
        has_poster: false,
        wanted_since: "2026-01-01T00:00:00Z",
        last_failure: "download_failed",
      },
      {
        title_id: 4,
        title: "Older Film",
        version_id: 41,
        resolution: "hd",
        profile_key: "hd-primary",
        has_poster: false,
        wanted_since: "2025-12-01T00:00:00Z",
        last_failure: null,
      },
    ],
  };
  fakeLibrary([
    row(3, "Ancient Film", "Ancient Film", {
      slots: {
        hd: {
          version_id: 31,
          profile: "hd-primary",
          state: "wanted",
          long_missing: true,
        },
        uhd: null,
      },
    }),
    row(4, "Older Film", "Older Film", {
      slots: {
        hd: {
          version_id: 41,
          profile: "hd-primary",
          state: "wanted",
          long_missing: true,
        },
        uhd: null,
      },
    }),
    row(5, "Recent Film", "Recent Film", {
      slots: {
        hd: {
          version_id: 51,
          profile: "hd-primary",
          state: "wanted",
          long_missing: false,
        },
        uhd: null,
      },
    }),
  ]);
  server.use(
    on(getAttention, ({ response }) =>
      response(200).json({
        count: rows.length,
        severity: rows.length ? "warning" : null,
        rows,
        long_missing,
        originals: { count: 0, items: [] },
      }),
    ),
  );
}

describe("Long Missing on the Overview", () => {
  it("is not in Needs attention, which keeps only the rows the server raised", async () => {
    fakeLongMissing([warning]);
    renderApp();

    const section = await screen.findByRole("region", {
      name: /needs attention/i,
    });
    expect(
      await within(section).findByText("Imports copy instead of moving"),
    ).toBeInTheDocument();
    expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    expect(section).not.toHaveTextContent(/long missing/i);
    expect(
      within(section).queryByRole("button", {
        name: /show|hide|open in library/i,
      }),
    ).not.toBeInTheDocument();
  });

  it("leaves Needs attention out when Long Missing is all there is", async () => {
    fakeLongMissing();
    renderApp();

    await within(
      await screen.findByRole("region", { name: "Downloading" }),
    ).findByText("Nothing downloading");
    expect(
      screen.queryByRole("region", { name: /needs attention/i }),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Home" }),
    ).toBeInTheDocument(); // no "N need attention" in its name
  });
});
