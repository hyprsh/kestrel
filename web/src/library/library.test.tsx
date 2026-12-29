import { on } from "../test/v2";
import { getTitle, listTitles } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import { App } from "../App";
import { detail, fakeLibrary, row, movieFile } from "../test/library";
import { fakeRequests, oneRequest, request } from "../test/requests";
import { server } from "../test/server";
import { openFromLibrary } from "../test/openFromLibrary";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const rows = () => [
  row(1, "Paddington", "Ein Bär namens Paddington", {
    slots: {
      hd: {
        version_id: 11,
        profile: "any-primary",
        state: "wanted",
        long_missing: false,
      },
      uhd: {
        version_id: 12,
        profile: "4k-primary",
        state: "filled",
        long_missing: false,
      },
    },
  }),
  row(2, "Heat", "Heat", { year: 1995 }),
  row(3, "Zodiac", "Zodiac", { year: 2007 }),
];

async function openLibrary() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  return screen.findByRole("listbox", { name: /library/i });
}

const theList = () => screen.getByRole("listbox", { name: /library/i });
const selected = () =>
  within(screen.getByRole("listbox", { name: /library/i })).getByRole(
    "option",
    { selected: true },
  );
const filter = () =>
  screen.getByRole("combobox", { name: "Filter the Library" });
const shown = (list: HTMLElement) =>
  within(list)
    .queryAllByRole("option")
    .map((o) => o.textContent);

describe("the Library list", () => {
  it("shows the title and year and a line on why the Title is in its state, with the size of all in the footer", async () => {
    fakeLibrary([
      ...rows(),
      row(4, "Amélie", "Die fabelhafte Welt der Amélie", {
        year: 2001,
        size: 8 * 1024 ** 3,
        wanted_since: null,
        added_at: "2025-01-01T00:00:00Z",
        slots: {
          hd: {
            version_id: 41,
            profile: "hd-primary",
            state: "filled",
            long_missing: false,
          },
          uhd: null,
        },
      }),
    ]);
    const list = await openLibrary();

    const first = await within(list).findByRole("option", {
      name: /paddington/i,
    });
    expect(first).toHaveTextContent("Paddington2014");
    // One Version of two is Wanted: the line names its Slot, and says Kestrel has not looked yet.
    expect(first.querySelector("[data-state-line]")).toHaveTextContent(
      /^HD Wanted for .* · not searched yet$/,
    );
    // A Title that wants nothing says what it holds: here its Primary-Language title.
    const amelie = within(list).getByRole("option", { name: /amélie/i });
    expect(amelie.querySelector("[data-state-line]")).toHaveTextContent(
      "Die fabelhafte Welt der Amélie",
    );
    expect(screen.getByText("4 of 4 · 8 GB")).toBeInTheDocument();
  });

  it("cuts a long name before its year, so the year always shows", async () => {
    fakeLibrary([
      row(
        1,
        "Summer Lantern Awakens Beyond The Quiet Harbour",
        "Summer Lantern Awakens Beyond The Quiet Harbour",
        { year: 2024 },
      ),
    ]);
    const list = await openLibrary();
    const option = await within(list).findByRole("option", {
      name: /summer lantern/i,
    });
    const name = option.querySelector("[data-title]")!;
    const year = within(option as HTMLElement).getByText("2024");
    // The year is its own element beside the name (the one the row cuts), never inside it.
    expect(name.contains(year)).toBe(false);
    expect(name.parentElement).toBe(year.parentElement);
  });

  it("shows a tick box on every poster, out of the Tab order", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    const boxes = await within(list).findAllByRole("checkbox", {
      name: /^Select /,
    });
    expect(boxes).toHaveLength(3);
    for (const b of boxes) expect(b).toHaveAttribute("tabindex", "-1");
  });

  it("is driven by j and k, the left and right arrow keys and Enter", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    expect(selected()).toHaveTextContent("Paddington");

    await userEvent.keyboard("j");
    expect(selected()).toHaveTextContent("Heat");
    await userEvent.keyboard("{ArrowRight}");
    expect(selected()).toHaveTextContent("Zodiac");
    await userEvent.keyboard("j"); // clamped at the end
    expect(selected()).toHaveTextContent("Zodiac");
    await userEvent.keyboard("k");
    expect(selected()).toHaveTextContent("Heat");
    await userEvent.keyboard("{ArrowLeft}");
    expect(selected()).toHaveTextContent("Paddington");
    await userEvent.keyboard("k"); // clamped at the start
    expect(selected()).toHaveTextContent("Paddington");

    // Enter opens the Title's page, Escape goes back to the list.
    await userEvent.keyboard("{Enter}");
    const pane = await screen.findByRole("region", { name: /paddington/i });
    expect(pane).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(theList()).toHaveFocus());
    await userEvent.keyboard("j");
    expect(selected()).toHaveTextContent("Heat");
  });

  it("moves a row at a time with the up and down arrows", async () => {
    // Without a measured width a row holds six posters.
    fakeLibrary(
      Array.from({ length: 8 }, (_, i) =>
        row(i + 1, `Title ${i + 1}`, `Title ${i + 1}`, {
          added_at: `2025-01-0${9 - i}T00:00:00Z`,
        }),
      ),
    );
    const list = await openLibrary();
    await within(list).findAllByRole("option");

    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    expect(selected()).toHaveTextContent("Title 8");
    await userEvent.keyboard("{ArrowUp}");
    expect(selected()).toHaveTextContent("Title 2");
    // The last row is short: below the third poster there is none, so its end takes the cursor.
    await userEvent.keyboard("{ArrowRight}{ArrowDown}");
    expect(selected()).toHaveTextContent("Title 8");
  });

  it("marks the cursor option with aria-current and scrolls it into view as j and k move it", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    fakeLibrary(rows());
    const list = await openLibrary();
    const options = await within(list).findAllByRole("option");
    const current = () => document.querySelector('[aria-current="true"]');

    expect(current()).toBe(options[0]);
    await userEvent.keyboard("j");
    expect(current()).toBe(options[1]);
    expect(current()).toBe(selected());
    expect(scroll.mock.contexts.at(-1)).toBe(options[1]);
    await userEvent.keyboard("k");
    expect(current()).toBe(options[0]);
  });

  it("is one Tab stop, and a click on a row selects it", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    const options = await within(list).findAllByRole("option");
    expect(list).toHaveFocus();
    // The Slot chips are buttons for the pointer; none is a Tab stop.
    for (const b of within(list).queryAllByRole("button"))
      expect(b).toHaveAttribute("tabindex", "-1");

    await userEvent.tab();
    expect(list).not.toHaveFocus();
    expect(list.contains(document.activeElement)).toBe(false);

    await userEvent.click(options[2]);
    const pane = await screen.findByRole("region", { name: /zodiac/i });
    expect(pane).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(theList()).toHaveFocus());
    expect(selected()).toHaveTextContent("Zodiac");
  });

  it("filters from the keyboard: / focuses the filter, arrows keep moving, Escape clears it", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");

    await userEvent.keyboard("/");
    const field = filter();
    expect(field).toHaveFocus();
    await userEvent.keyboard("o"); // Heat has no o; Paddington and Zodiac do
    expect(within(list).getAllByRole("option")).toHaveLength(2);
    expect(screen.getByText("2 of 3")).toBeInTheDocument();

    await userEvent.keyboard("{ArrowDown}");
    expect(selected()).toHaveTextContent("Zodiac");
    await userEvent.keyboard("{Escape}");
    expect(field).toHaveValue("");
    expect(within(list).getAllByRole("option")).toHaveLength(3);
    expect(list).toHaveFocus();
  });

  it("filters by the Primary-Language title too", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    await userEvent.type(filter(), "bär");
    expect(within(list).getAllByRole("option")).toHaveLength(1);
    expect(selected()).toHaveTextContent("Paddington");
  });

  it("says so when the Library is empty and offers to add", async () => {
    fakeLibrary([]);
    await openLibrary();
    expect(await screen.findByText(/nothing here yet/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /add a title/i }));
    expect(
      await screen.findByRole("dialog", { name: /command menu/i }),
    ).toBeInTheDocument();
  });

  it("shows the key hints and the count in the footer", async () => {
    fakeLibrary(rows());
    await openLibrary();

    const count = await screen.findByText("3 of 3");
    const footer = count.closest("footer");
    expect(footer).toBeInTheDocument();
    expect(within(footer!).getByText("j")).toBeInTheDocument();
  });
});

describe("the Library filter", () => {
  it("narrows by kind:", async () => {
    fakeLibrary([
      ...rows(),
      row(4, "Breaking Bad", "Breaking Bad", { kind: "series" }),
    ]);
    const list = await openLibrary();
    await within(list).findAllByRole("option");

    await userEvent.type(filter(), "kind:series ");
    expect(shown(list)).toEqual([expect.stringContaining("Breaking Bad")]);
  });

  it("gives the arrows and Enter to the suggestions while they are open, and to the list again after", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    const user = userEvent.setup();

    await user.keyboard("/");
    await user.keyboard("resolution:");
    const suggestions = await screen.findByRole("listbox", {
      name: "Suggestions",
    });
    await user.keyboard("{ArrowDown}");
    expect(
      within(suggestions).getByRole("option", { selected: true }),
    ).toHaveTextContent("uhd");
    expect(
      within(list).getByRole("option", { selected: true }),
    ).toHaveTextContent("Paddington"); // the list stays put
    await user.keyboard("{Enter}");
    expect(filter()).toHaveValue("resolution:uhd");
    expect(filter()).toHaveFocus();

    await user.keyboard(" ");
    await user.keyboard("{Escape}"); // clears the filter and steps back to the list
    expect(filter()).toHaveValue("");
    expect(list).toHaveFocus();
  });

  it('explains its qualifiers behind "?"', async () => {
    fakeLibrary(rows());
    await openLibrary();
    await userEvent.click(screen.getByRole("button", { name: "Query Help" }));
    const help = screen.getByRole("dialog", { name: "Query Help" });
    for (const q of ["kind:", "is:", "resolution:", "profile:", "sort:"])
      expect(within(help).getByText(q)).toBeInTheDocument();
  });

  it("keeps the filter in the address bar", async () => {
    fakeLibrary(rows());
    const list = await openLibrary();
    await within(list).findAllByRole("option");

    await userEvent.type(filter(), "is:wanted pad");
    expect(location.pathname).toBe("/library");
    expect(new URLSearchParams(location.search).get("q")).toBe("is:wanted pad");
    expect(shown(list)).toEqual([expect.stringContaining("Paddington")]);
  });

  it("opens a bookmarked, filtered Library", async () => {
    fakeLibrary(rows());
    history.replaceState(null, "", "/library?q=resolution%3Auhd");
    renderApp();

    const list = await screen.findByRole("listbox", { name: /library/i });
    expect(
      await screen.findByRole("combobox", { name: "Filter the Library" }),
    ).toHaveValue("resolution:uhd");
    await within(list).findAllByRole("option");
    expect(shown(list)).toEqual([expect.stringContaining("Paddington")]);
  });
});

describe("the Library detail pane", () => {
  it("shows a Version row per Slot with Profile and status", async () => {
    fakeLibrary(rows());
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });

    expect(
      await within(pane).findByRole("heading", { name: "Paddington" }),
    ).toBeInTheDocument();
    expect(pane).toHaveTextContent("Ein Bär namens Paddington");
    const hd = within(pane).getByRole("listitem", { name: "HD" });
    const uhd = within(pane).getByRole("listitem", { name: "4K" });
    expect(await within(hd).findByText("Any")).toBeInTheDocument(); // the Profile's name arrives with GET /profiles
    expect(hd).toHaveTextContent("Wanted");
    expect(uhd).toHaveTextContent("4K");
    expect(uhd).toHaveTextContent("Have");
  });

  it("follows the selection", async () => {
    fakeLibrary(rows());
    renderApp();
    await openFromLibrary(/paddington/i);
    await screen.findByRole("heading", { name: "Paddington" });
    // Back on the list the cursor is where it was; the next row opens with Enter.
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("j{Enter}");
    expect(
      await screen.findByRole("heading", { name: "Heat" }),
    ).toBeInTheDocument();
  });

  it("says who requested the Title and from where", async () => {
    fakeLibrary(rows());
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(
          detail(rows()[0], {
            requests: [
              {
                id: 5,
                source: "silo",
                requester_name: "Anna",
                created_at: "2026-10-01T10:00:00Z",
              },
            ],
          }),
        ),
      ),
    );
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });
    const chip = await within(pane).findByRole("link", {
      name: /^Request: Requested by Anna via Silo on Oct 1, 2026/,
    });
    expect(chip).toHaveTextContent("Requested by Anna \u00b7 Silo");
    expect(chip).toHaveAttribute("href", expect.stringMatching(/requests\/5$/));
  });

  it("opens exactly that Request from the chip", async () => {
    fakeLibrary(rows());
    const items = [
      request({ id: 5, title: "Paddington" }),
      request({ id: 6, title: "Paddington 2" }),
    ];
    fakeRequests(items);
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(
          detail(rows()[0], {
            requests: [
              {
                id: 5,
                source: "silo",
                requester_name: "Anna",
                created_at: "2026-10-01T10:00:00Z",
              },
            ],
          }),
        ),
      ),
      oneRequest(items),
    );
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });
    await userEvent.click(
      await within(pane).findByRole("link", {
        name: /^Request: Requested by Anna/,
      }),
    );

    const open = await screen.findByRole("region", { name: "Request" });
    expect(open).toHaveTextContent("Paddington");
    expect(open).not.toHaveTextContent("Paddington 2");
    expect(location.pathname).toBe("/requests/5");
  });

  it("shows the poster when the Title has one", async () => {
    fakeLibrary(rows());
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(detail(rows()[0], { has_poster: true })),
      ),
    );
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });
    expect(
      await within(pane).findByRole("img", { name: /poster/i }),
    ).toHaveAttribute("src", expect.stringContaining("/titles/1/poster"));
  });

  it("shows a Version's file with its quality, probed languages and Score", async () => {
    fakeLibrary(rows());
    const d = detail(rows()[0]);
    const hd = d.versions.hd!;
    hd.state = "filled";
    hd.file = movieFile({
      path: "/data/media/movies/P/P.mkv",
      size: 8 * 1024 ** 3,
      release_name: "Paddington.2014.1080p.BluRay.x264-GRP",
      score: 1750,
      quality: "Bluray-1080p",
      languages: ["English", "German"],
      imported_at: "2026-10-17T12:00:00Z",
    });
    server.use(on(getTitle, ({ response }) => response(200).json(d)));
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });
    // The open row says what the file is, not the release it was grabbed as.
    const hdRow = await within(pane).findByRole("listitem", { name: "HD" });
    await userEvent.click(
      within(hdRow).getByRole("button", { name: "HD Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "File Details…" }),
    );
    const details = within(
      await screen.findByRole("dialog", { name: "HD File Details" }),
    );
    expect(
      (await details.findByText("Quality")).nextElementSibling,
    ).toHaveTextContent("BluRay 1080p");
    expect(details.getByText("Audio").nextElementSibling).toHaveTextContent(
      "English, German",
    );
    expect(details.getByText("Score").nextElementSibling).toHaveTextContent(
      "1,750",
    );
    expect(
      within(pane).queryByText("Paddington.2014.1080p.BluRay.x264-GRP"),
    ).not.toBeInTheDocument();
  });

  it("shows the Movie's file path in File Details", async () => {
    fakeLibrary(rows());
    const d = detail(rows()[0]);
    const hd = d.versions.hd!;
    hd.state = "filled";
    hd.file = movieFile({
      path: "/data/media/movies/P/P.mkv",
      size: 8 * 1024 ** 3,
      score: null,
    });
    server.use(on(getTitle, ({ response }) => response(200).json(d)));
    renderApp();
    await openFromLibrary(/paddington/i);
    const pane = await screen.findByRole("region", { name: /paddington/i });

    const row = await within(pane).findByRole("listitem", { name: "HD" });
    await userEvent.click(
      within(row).getByRole("button", { name: "HD Actions" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "File Details…" }),
    );
    const details = within(
      await screen.findByRole("dialog", { name: "HD File Details" }),
    );
    expect(
      (await details.findByText("Path")).nextElementSibling,
    ).toHaveTextContent("/data/media/movies/P/P.mkv");
    expect(
      details.queryByRole("button", { name: "Upgrade Search" }),
    ).not.toBeInTheDocument();
  });
});

describe("the Library list posters", () => {
  it("shows a Title its poster, and the placeholder without a request when it has none", async () => {
    fakeLibrary([
      row(1, "Paddington", "Paddington", { has_poster: true }),
      row(2, "Heat", "Heat", { has_poster: false }),
    ]);
    const list = await openLibrary();

    const withPoster = await within(list).findByRole("option", {
      name: /paddington/i,
    });
    const without = within(list).getByRole("option", { name: /heat/i });
    expect(withPoster.querySelector("[data-poster] img")).toHaveAttribute(
      "src",
      expect.stringMatching(/\/titles\/1\/poster$/),
    );
    expect(without.querySelector("[data-poster]")).toBeInTheDocument();
    expect(without.querySelector("[data-poster] img")).not.toBeInTheDocument();
  });

  it("reserves a poster box for each loading card", async () => {
    server.use(on(listTitles, () => new Promise(() => {})));
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );

    const list = await screen.findByRole("listbox", { name: /library/i });
    // Two rows of six cards, each a poster's box over a line.
    expect(list.querySelectorAll('[style*="width: 100%"]')).toHaveLength(12);
  });
});

describe("the Library state tabs and sort", () => {
  it("sorts by name, year and size both ways, from the address bar too", async () => {
    fakeLibrary([
      row(1, "Zodiac", "Zodiac", { year: 2007, size: 2 }),
      row(2, "alien", "alien", { year: 1979, size: 3 }),
      row(3, "Heat", "Heat", { year: 1995, size: 1 }),
    ]);
    const list = await openLibrary();
    await within(list).findAllByRole("option");
    const order = () =>
      within(list)
        .getAllByRole("option")
        .map((o) => o.querySelector("[data-title]")?.textContent);
    expect(order()).toEqual(["Zodiac", "alien", "Heat"]); // as added

    await userEvent.click(screen.getByRole("button", { name: /^Sort/ }));
    await userEvent.click(
      screen.getByRole("menuitemradio", { name: "Name A–Z" }),
    );
    expect(filter()).toHaveValue("sort:name-asc");
    expect(order()).toEqual(["alien", "Heat", "Zodiac"]);
    expect(new URLSearchParams(location.search).get("q")).toBe("sort:name-asc");

    await userEvent.clear(filter());
    await userEvent.type(filter(), "sort:year-asc");
    expect(order()).toEqual(["alien", "Heat", "Zodiac"]);
    await userEvent.clear(filter());
    await userEvent.type(filter(), "sort:size-desc");
    expect(order()).toEqual(["alien", "Zodiac", "Heat"]);
  });
});
