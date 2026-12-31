import { on } from "../test/v2";
import { getTitle } from "@contract/library.ts";
// A phone's Library rows draw a chip per Version, HD first; where no Title has a 4K Version the chips say the state alone.
import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import type { TitleRow } from "../api/queries";
import {
  detail,
  fakeLibrary,
  row,
  version as titleVersion,
} from "../test/library";
import { server } from "../test/server";
import { grab, rawQueueItem } from "../test/queue";
import { listQueue } from "@contract/acquire.ts";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

/** A phone's screen, and with `hover` a pointer that can rest on things. */
const stubPhone = (hover = false) =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches:
      q.includes("max-width: 639") || (hover && q.includes("hover: hover")),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

async function openLibrary() {
  history.replaceState(null, "", "/library");
  renderApp();
  // A phone draws posters; the rows with chips come with the tick boxes.
  await userEvent.click(
    await screen.findByRole("button", { name: "Library actions" }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: "Select Titles" }),
  );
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
  next_search_at: null,
  cutoff: null,
  episodes_have: null,
  episodes_aired: null,
  ...over,
});
const versions = (
  hd: Version | null,
  uhd: Version | null = null,
): TitleRow["versions"] => ({ hd, uhd });

describe("Library rows: Version chips", () => {
  beforeEach(() => stubPhone());
  afterEach(() => vi.unstubAllGlobals());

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
    const zodiac = within(list).getByRole("option", { name: /zodiac/i });
    expect(
      within(zodiac)
        .getByRole("button", { name: /^HD:/ })
        .compareDocumentPosition(
          within(zodiac).getByRole("button", { name: /^4K:/ }),
        ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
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

  it("says Upgrade wanted for a Version that has a file below its Cutoff, and lets Wanted win", async () => {
    fakeLibrary([
      row(1, "Heat", "Heat", {
        versions: versions(version("filled", { cutoff: "below" })),
      }),
      row(2, "Zodiac", "Zodiac", {
        versions: versions(version("filled", { cutoff: "at" })),
      }),
      row(3, "Mike", "Mike", {
        kind: "series",
        versions: versions(
          version("filled", {
            cutoff: "below",
            episodes_have: 8,
            episodes_aired: 8,
          }),
        ),
      }),
      row(4, "Glass", "Glass", {
        versions: versions(
          version("wanted", { cutoff: "below", long_missing: true }),
        ),
      }),
    ]);
    const list = await openLibrary();
    const chip = async (title: RegExp) =>
      within(
        await within(list).findByRole("option", { name: title }),
      ).getByRole("button", { name: /^HD:/ });
    const heat = await chip(/heat/i);
    expect(heat).toHaveAccessibleName("HD: Upgrade wanted");
    expect(heat).toHaveTextContent(/^Upgrade wanted$/);
    expect(heat).toHaveAttribute("data-state", "upgrade");
    expect(await chip(/zodiac/i)).toHaveAccessibleName("HD: Have");
    expect(await chip(/mike/i)).toHaveAccessibleName(
      "HD: Upgrade wanted · 8 of 8 aired episodes",
    );
    expect(await chip(/glass/i)).toHaveAccessibleName("HD: Long Missing");
    await userEvent.click(heat);
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      "Upgrade wanted",
    );
  });

  it("says Downloading, not Upgrade wanted, while a Grab upgrades a Version below its Cutoff", async () => {
    fakeLibrary([
      row(1, "Heat", "Heat", {
        versions: versions(version("filled", { cutoff: "below" })),
      }),
    ]);
    server.use(
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [rawQueueItem({ ...grab(1, "hd", 40), is_upgrade: true })],
          stalled: [],
        }),
      ),
    );
    const list = await openLibrary();
    expect(
      await within(list).findByRole("button", { name: "HD: Downloading 40%" }),
    ).toHaveAttribute("data-state", "downloading");
  });

  it.each([
    [4 * 3_600_000 + 20_000, "Wanted 12 days · next search in 4 h"],
    [-3_600_000, "Wanted 12 days · search due now"],
  ])(
    "says when a Wanted Version is next searched, %p ms from now",
    async (away, words) => {
      fakeLibrary([
        row(1, "Heat", "Heat", {
          versions: versions(
            version("wanted", {
              wanted_since: new Date(
                Date.now() - 12 * 86_400_000,
              ).toISOString(),
              next_search_at: new Date(Date.now() + away).toISOString(),
            }),
          ),
        }),
      ]);
      const list = await openLibrary();
      await userEvent.click(
        await within(list).findByRole("button", { name: "HD: Wanted" }),
      );
      expect(await screen.findByRole("dialog")).toHaveTextContent(words);
    },
  );

  it("says how far a Grab is in the Version's chip", async () => {
    fakeLibrary([row(1, "Heat", "Heat")]);
    server.use(
      on(listQueue, ({ response }) =>
        response(200).json({
          items: [rawQueueItem(grab(1, "hd", 40))],
          stalled: [],
        }),
      ),
    );
    const list = await openLibrary();
    expect(
      await within(list).findByRole("button", { name: "HD: Downloading 40%" }),
    ).toBeInTheDocument();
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
    // The phone's poster rows go away with the filter, and the list is drawn anew.
    await waitFor(() => {
      const shown = within(
        screen.getByRole("listbox", { name: "Library" }),
      ).getAllByRole("option");
      expect(shown).toHaveLength(1);
      expect(shown[0]).toHaveTextContent("Zodiac");
    });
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
    await userEvent.click(screen.getByRole("button", { name: "Library" }));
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
    stubPhone(true);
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
  });
});
