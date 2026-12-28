import { on } from "../test/v2";
import { getTitle } from "@contract/library.ts";
// The Library list draws a chip per Version, HD first; where no Title has a 4K Version the chips say the state alone.
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import type { TitleRow } from "../api/queries";
import {
  detail,
  fakeLibrary,
  row,
  version as titleVersion,
} from "../test/library";
import { server } from "../test/server";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

async function openLibrary() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  return screen.findByRole("listbox", { name: /library/i });
}

type Version = NonNullable<TitleRow["versions"]["hd"]>;
const version = (
  state: Version["state"],
  over: Partial<Version> = {},
): Version => ({
  id: Math.floor(Math.random() * 1e6),
  profile_key: "hd-primary",
  state,
  long_missing: false,
  wanted_since: null,
  episodes_have: null,
  episodes_aired: null,
  ...over,
});
const versions = (
  hd: Version | null,
  uhd: Version | null = null,
): TitleRow["versions"] => ({ hd, uhd });

describe("Library rows: Version chips", () => {
  it("draws an unmonitored, not out yet Title as Not monitored on its row and chip, with not out yet in the tooltip", async () => {
    fakeLibrary([
      row(1, "Saul", "Saul", {
        kind: "series",
        monitored: false,
        versions: versions(version("unreleased")),
      }),
      row(2, "Glass", "Glass", {
        kind: "series",
        monitored: true,
        versions: versions(version("unreleased")),
      }),
    ]);
    const list = await openLibrary();
    const saul = await within(list).findByRole("option", { name: /saul/i });
    expect(saul).toHaveTextContent("Not monitored");
    expect(saul.querySelector('[data-slot="hd"]')).toHaveAttribute(
      "data-state",
      "unmonitored",
    );
    expect(
      within(saul).getByRole("button", {
        name: "HD: Not monitored · not out yet",
      }),
    ).toHaveAttribute("data-state", "unmonitored");
    const glass = within(list).getByRole("option", { name: /glass/i });
    expect(glass).toHaveTextContent("Not out yet");
    expect(glass.querySelector('[data-slot="hd"]')).toHaveAttribute(
      "data-state",
      "unreleased",
    );
  });

  it("names the Version in every chip while any Title has a 4K one", async () => {
    fakeLibrary([
      row(1, "Heat", "Heat"),
      row(2, "Zodiac", "Zodiac", {
        versions: versions(version("filled"), version("filled")),
      }),
    ]);
    const list = await openLibrary();
    const heat = await within(list).findByRole("option", { name: /heat/i });
    expect(
      within(heat).getByRole("button", { name: "HD: Wanted" }),
    ).toHaveTextContent("HD");
  });

  it("drops the Version name when no Title has a 4K one, and says the state alone", async () => {
    fakeLibrary([
      row(1, "Heat", "Heat"),
      row(2, "Zodiac", "Zodiac", { versions: versions(version("filled")) }),
      row(3, "Mike", "Mike", {
        kind: "series",
        versions: versions(
          version("wanted", { episodes_have: 5, episodes_aired: 8 }),
        ),
      }),
    ]);
    const list = await openLibrary();
    const chip = async (title: RegExp, name: string | RegExp) =>
      within(
        await within(list).findByRole("option", { name: title }),
      ).getByRole("button", { name });
    expect(await chip(/heat/i, "HD: Wanted")).toHaveTextContent(/^Wanted$/);
    expect(await chip(/zodiac/i, "HD: Have")).toHaveTextContent(/^Have$/);
    expect(await chip(/mike/i, /^HD: Wanted/)).toHaveTextContent(/^5\/8$/);
  });

  it("narrows to the Titles with a 4K Version through resolution:", async () => {
    fakeLibrary([
      row(1, "Heat", "Heat"),
      row(2, "Zodiac", "Zodiac", {
        versions: versions(version("filled"), version("wanted")),
      }),
    ]);
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    await userEvent.type(
      screen.getByRole("combobox", { name: "Filter the Library" }),
      "resolution:uhd",
    );
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(within(list).getByRole("option")).toHaveTextContent("Zodiac");
  });

  it("opens a popover with what the Version holds, and its Open link opens the Title at that Version", async () => {
    const since = new Date(Date.now() - 12 * 86_400_000).toISOString();
    fakeLibrary([
      row(1, "Paddington", "Paddington", {
        versions: versions(
          version("filled", { id: 11 }),
          version("wanted", {
            id: 12,
            profile_key: "4k-primary",
            wanted_since: since,
          }),
        ),
      }),
      row(2, "Heat", "Heat", {
        versions: versions(
          version("filled", { id: 21 }),
          version("unmonitored"),
        ),
      }),
    ]);
    const list = await openLibrary();
    const pad = await within(list).findByRole("option", {
      name: /paddington/i,
    });
    await userEvent.click(
      within(pad).getByRole("button", { name: /^4K: Wanted/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(/^4K/);
    expect(dialog).toHaveTextContent("Wanted 12 days");
    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(location.search).toContain("slot=uhd"));
    // The Title page marks the Version it was opened at.
    expect(
      await screen.findByRole("region", { name: "Versions" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(document.getElementById("version-uhd")).toHaveAttribute(
        "data-current",
      ),
    );

    // A Movie's file is not in the list: the popover asks the Title's page for it, shows a Skeleton line meanwhile, and keeps it cached.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const heat = row(2, "Heat", "Heat", {
      versions: versions(version("filled", { id: 21 })),
    });
    server.use(
      on(getTitle, async ({ response }) => {
        await gate;
        return response(200).json(
          detail(heat, {
            versions: {
              hd: titleVersion(21, "hd-primary", "filled", {
                file: {
                  video_codec: "H.265",
                  hdr: "HDR10",
                  audio_codec: "DDP",
                  audio_channels: "5.1",
                  quality: "Bluray-1080p",
                  size: 18 * 1024 ** 3,
                  path: "/m/Heat.mkv",
                  release_name: "Heat",
                  score: 1,
                  imported_at: heat.added_at,
                  languages: [],
                  misfit: false,
                  release_group: null,
                  custom_formats: [],
                },
              }),
              uhd: null,
            },
          }),
        );
      }),
    );
    // Back from the Title's page, to the list.
    await userEvent.click(screen.getByRole("link", { name: "Library" }));
    const back = await screen.findByRole("listbox", { name: "Library" });
    await userEvent.click(
      within(within(back).getByRole("option", { name: /heat/i })).getByRole(
        "button",
        { name: /^HD: Have/ },
      ),
    );
    const file = await screen.findByRole("dialog");
    expect(file).not.toHaveTextContent("Bluray-1080p");
    await act(async () => release());
    await waitFor(() =>
      expect(file).toHaveTextContent(
        "Bluray-1080p \u00b7 H.265 \u00b7 HDR10 \u00b7 DDP 5.1 \u00b7 18 GB",
      ),
    );
  });

  it("opens on hover without taking focus from the filter field", async () => {
    const hover = vi.fn((q: string) => ({
      matches: q.includes("hover: hover"),
      media: q,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    vi.stubGlobal("matchMedia", hover);
    try {
      fakeLibrary([
        row(1, "Paddington", "Paddington"),
        row(2, "Heat", "Heat", {
          versions: versions(version("filled"), version("wanted")),
        }),
      ]);
      const list = await openLibrary();
      const field = screen.getByRole("combobox", {
        name: "Filter the Library",
      });
      field.focus();
      expect(field).toHaveFocus();

      await userEvent.hover(
        within(
          await within(list).findByRole("option", { name: /heat/i }),
        ).getByRole("button", { name: /^4K:/ }),
      );

      expect(
        await screen.findByRole("dialog", { name: /^4K/ }),
      ).toBeInTheDocument();
      expect(field).toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
