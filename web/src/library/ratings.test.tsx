import { on } from "../test/v2";
import { getTitle, lookup, lookupTitle } from "@contract/library.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import type { TitleDetail } from "../api/queries";
import { App } from "../App";
import { detail, fakeLibrary, row, type LookupResult } from "../test/library";
import { server } from "../test/server";
import { Ratings } from "./Ratings";

type Rating = TitleDetail["ratings"][number];

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const tmdb = (
  value: number,
  votes: number,
  url = "https://www.themoviedb.org/movie/116149",
): Rating => ({ source: "tmdb", value, scale: 10, votes, url });

describe("TMDB's audience rating", () => {
  it("reads as the source, the rating to one decimal and the votes, shortened", () => {
    const text = (rating: Rating) =>
      render(<Ratings ratings={[rating]} />).container.textContent;
    expect(text(tmdb(8.4, 21345))).toBe("TMDB 8.4 (21k)");
    expect(text(tmdb(7.25, 4912))).toBe("TMDB 7.3 (4.9k)");
    expect(text(tmdb(6.9, 31))).toBe("TMDB 6.9 (31)");
    expect(text(tmdb(9, 1000))).toBe("TMDB 9.0 (1k)");
    expect(text(tmdb(8.9, 2_400_000))).toBe("TMDB 8.9 (2.4M)");
    expect(
      text({
        source: "tmdb",
        value: null,
        scale: 10,
        votes: 0,
        url: null,
      } as never),
    ).toBe("");
  });

  it("shows on the Title page's metadata line, linking to the Title on TMDB", async () => {
    const heat = row(1, "Heat", "Heat");
    fakeLibrary([heat]);
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(
          detail(heat, {
            ratings: [tmdb(8.4, 21345, "https://www.themoviedb.org/movie/949")],
          }),
        ),
      ),
    );
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    const pane = await screen.findByRole("region", { name: "Heat" });

    const link = await within(pane).findByRole("link", { name: "TMDB 8.4" });
    expect(link).toHaveAttribute(
      "href",
      "https://www.themoviedb.org/movie/949",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link.parentElement?.parentElement).toHaveTextContent(
      /^2014\s*·\s*1 h 35 min\s*·\s*PG\s*·\s*TMDB 8\.4\s*·\s*Original EN$/,
    );
  });

  it("shows in the search results with its votes", async () => {
    fakeLibrary([]);
    const result = (
      id: number,
      title: string,
      ratings: Rating[],
    ): LookupResult => ({
      kind: "movie",
      tmdb_id: id,
      tvdb_id: null,
      title,
      year: 2014,
      poster: null,
      in_library: null,
      addable: true,
      not_addable_reason: null,
      network: null,
      origin_country: null,
      seasons: null,
      runtime_minutes: null,
      ratings,
    });
    server.use(
      on(lookup, ({ response }) =>
        response(200).json({
          items: [
            result(116149, "Paddington", [tmdb(7.3, 4912)]),
            result(5, "Paddington Unrated", []),
          ],
          did_you_mean: null,
        }),
      ),
      on(lookupTitle, ({ response }) =>
        response(200).json({
          kind: "movie",
          tmdb_id: 116149,
          title: "Paddington",
          year: 2014,
          overview: "",
          in_library: null,
          certification: null,
          certification_country: null,
          versions: { hd: "hd-primary", uhd: null },
          ratings: [tmdb(7.3, 4912)],
          poster: null,
          runtime_minutes: null,
          genres: [],
        }),
      ),
    );
    renderApp();
    await screen.findByRole("navigation");
    await userEvent.keyboard("{Control>}k{/Control}");
    const menu = await screen.findByRole("dialog", { name: /command menu/i });
    await userEvent.keyboard("padd");

    const rated = await within(menu).findByRole("option", {
      name: /^Paddington 2014 Movie · TMDB 7\.3 from 4,912 votes/,
    });
    expect(
      within(menu).getByRole("option", { name: /Paddington Unrated/ }),
    ).not.toHaveTextContent("TMDB");

    await userEvent.click(rated); // its page links the rating to TMDB
    const link = await within(menu).findByRole("link", {
      name: "TMDB 7.3 (4.9k)",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://www.themoviedb.org/movie/116149",
    );
  });
});
