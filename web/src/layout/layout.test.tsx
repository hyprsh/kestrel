import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import { useState } from "react";
import { NavItem } from "../components/NavList";
const slotKeys = ["standard", "4k"];
import type { Facet } from "../filter/qualifiers";
import { FacetFilterButton, FilterButton, SortButton } from "./FilterButton";
import { PageSurface } from "./PageSurface";
import { SectionBlock } from "./SectionBlock";
import {
  FilterChips,
  SidePanel,
  SidePanelPhoneContext,
  SidePanelViews,
} from "./SidePanel";
import { WidePage } from "./WidePage";
import { MenuItem } from "../components/Menu";

describe("the layout pieces", () => {
  it("SectionBlock is a region named by its title and count, around its children", () => {
    render(
      <SectionBlock title="Downloading" count={3}>
        <p>rows</p>
      </SectionBlock>,
    );
    const region = screen.getByRole("region", { name: "Downloading · 3" });
    expect(
      within(region).getByRole("heading", { name: "Downloading · 3" }),
    ).toBeInTheDocument();
    expect(within(region).getByText("rows")).toBeInTheDocument();
  });

  it("PageSurface holds its children", () => {
    render(
      <PageSurface>
        <h1>Log In</h1>
      </PageSurface>,
    );
    expect(screen.getByRole("heading", { name: "Log In" })).toBeInTheDocument();
  });

  it("WidePage holds its children", () => {
    render(
      <WidePage>
        <h1>Set up Kestrel</h1>
      </WidePage>,
    );
    expect(
      screen.getByRole("heading", { name: "Set up Kestrel" }),
    ).toBeInTheDocument();
  });
});

describe("SidePanel", () => {
  const onRemove = vi.fn();
  const panel = (
    <SidePanel
      title="Library"
      actions={<button>Add</button>}
      filter={<input aria-label="Field" />}
      controls={<button>Filter</button>}
      chips={<FilterChips chips={[{ key: "a", label: "Wanted", onRemove }]} />}
      views={
        <SidePanelViews>
          <NavItem current="true" trailing={3} onClick={() => {}}>
            Everything
          </NavItem>
        </SidePanelViews>
      }
      footer={<span>3 of 6</span>}
    />
  );
  it("is a region named by its title: the h1, the status and the actions, then the views, the field, the controls and the chips", () => {
    render(panel);
    const region = screen.getByRole("complementary", { name: "Library" });
    expect(
      within(region).getByRole("heading", { level: 1, name: "Library" }),
    ).toBeInTheDocument();
    const order = [
      screen.getByRole("heading", { name: "Library" }),
      screen.getByText("3 of 6"),
      screen.getByRole("button", { name: "Add" }),
      screen.getByRole("navigation", { name: "Views" }),
      screen.getByRole("textbox", { name: "Field" }),
      screen.getByRole("button", { name: "Filter" }),
      screen.getByRole("button", { name: "Remove Wanted" }),
    ];
    for (let i = 1; i < order.length; i++)
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Everything/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
  });

  it("removes a chip when its button is pressed, and shows none without chips", async () => {
    const { rerender } = render(panel);
    await userEvent.click(
      screen.getByRole("button", { name: "Remove Wanted" }),
    );
    expect(onRemove).toHaveBeenCalledOnce();
    rerender(<FilterChips chips={[]} />);
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("is the screen header on a phone: the title with the phone extras and the actions, the field with the controls, and no views or footer", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }));
    render(
      <SidePanelPhoneContext.Provider value={<button>Health</button>}>
        {panel}
      </SidePanelPhoneContext.Provider>,
    );
    vi.unstubAllGlobals();
    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("heading", { name: "Library" }),
    ).toBeInTheDocument();
    const order = [
      screen.getByRole("button", { name: "Health" }),
      screen.getByRole("button", { name: "Add" }),
      screen.getByRole("textbox", { name: "Field" }),
      screen.getByRole("button", { name: "Filter" }),
    ];
    for (let i = 1; i < order.length; i++)
      expect(
        order[i - 1].compareDocumentPosition(order[i]) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(screen.queryByText("the list")).not.toBeInTheDocument();
    expect(screen.queryByText("3 of 6")).not.toBeInTheDocument();
  });
});

describe("FilterButton", () => {
  it("says how many are active in its name and holds what it is given", async () => {
    const { rerender } = render(
      <FilterButton count={0}>
        <MenuItem checked={false}>Wanted only</MenuItem>
      </FilterButton>,
    );
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
    rerender(
      <FilterButton count={2}>
        <MenuItem checked>Wanted only</MenuItem>
      </FilterButton>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Filter · 2" }));
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Wanted only" }),
    ).toHaveAttribute("aria-checked", "true");
  });
});

const facets: Facet[] = [
  {
    name: "slot",
    label: "Slot",
    help: "a Slot",
    values: slotKeys,
    excludable: true,
    options: { standard: { label: "Standard" }, "4k": { label: "4K" } },
  },
  {
    name: "kind",
    label: "Kind",
    help: "a kind",
    values: ["movie", "series"],
    excludable: true,
    options: { movie: { label: "Movies" }, series: { label: "Series" } },
  },
  {
    name: "sort",
    label: "Sort",
    single: "Newest added",
    help: "an order",
    values: ["name-asc"],
    options: { "name-asc": { label: "Name A–Z" } },
  },
];

function Harness({ start = "" }: { start?: string }) {
  const [query, setQuery] = useState(start);
  return (
    <>
      <output>{query}</output>
      <FacetFilterButton query={query} onQuery={setQuery} qualifiers={facets} />
      <SortButton query={query} onQuery={setQuery} qualifiers={facets} />
    </>
  );
}

describe("FacetFilterButton", () => {
  it("writes the token of a facet into the query, next to what is already there", async () => {
    render(<Harness start="heat" />);
    await userEvent.click(screen.getByRole("button", { name: "Filter" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "4K" }));
    expect(screen.getByRole("status")).toHaveTextContent("heat slot:4k");
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: "Series" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "heat slot:4k kind:series",
    );
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: "4K" }));
    expect(screen.getByRole("status")).toHaveTextContent("heat kind:series");
  });

  it("counts the facets that are active, not their values, and leaves Sort to its own button", async () => {
    render(<Harness start="slot:standard,4k kind:movie sort:name-asc" />);
    await userEvent.click(screen.getByRole("button", { name: "Filter · 2" }));
    expect(
      screen.queryByRole("menuitemcheckbox", { name: "Name A–Z" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Standard" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("menuitemcheckbox", { name: "Series" }),
    ).toHaveAttribute("aria-checked", "false");
  });
});

describe("SortButton", () => {
  it("names the sort, replaces its term and takes it out for the default", async () => {
    render(<Harness start="heat" />);
    await userEvent.click(
      screen.getByRole("button", { name: "Sort: Newest added" }),
    );
    expect(
      screen.getByRole("menuitemradio", { name: "Newest added" }),
    ).toHaveAttribute("aria-checked", "true");
    await userEvent.click(
      screen.getByRole("menuitemradio", { name: "Name A–Z" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("heat sort:name-asc");
    await userEvent.click(
      screen.getByRole("button", { name: "Sort: Name A–Z" }),
    );
    await userEvent.click(
      screen.getByRole("menuitemradio", { name: "Newest added" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent(/^heat$/);
  });
});
