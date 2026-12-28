import { QueryClient } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { server } from "../test/server";
import { getAbout, getNotices } from "@contract/updates.ts";
import { on } from "../test/v2";
import type { Reply } from "@contract/route.ts";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type About = Reply<typeof getAbout>;

const about = (over: Partial<About> = {}): About => ({
  version: "0.2.0",
  commit: "",
  license: "GPL-3.0-only",
  trash_commit: "14a4166673996301e588a4f70d03b9cfb760b50f",
  check_github_updates: true,
  update: null,
  checked_at: null,
  ...over,
});

describe("About", () => {
  it("shows the commit an edge build was made from next to the version", async () => {
    server.use(
      on(getAbout, ({ response }) =>
        response(200).json(about({ version: "edge", commit: "34e3846" })),
      ),
    );
    history.replaceState(null, "", "/about");
    renderApp();

    const kestrel = await screen.findByRole("region", { name: "Kestrel" });
    expect(
      await within(kestrel).findByText("edge (34e3846)"),
    ).toBeInTheDocument();
  });

  it("shows the version, licence, TRaSH commit, attribution, shortcuts and the update", async () => {
    server.use(
      on(getAbout, ({ response }) =>
        response(200).json(
          about({
            update: {
              version: "0.3.0",
              url: "https://github.com/hyprsh/kestrel/releases/tag/v0.3.0",
            },
          }),
        ),
      ),
      on(getNotices, ({ response }) =>
        response(200).json({
          markdown: "# Third-party notices\n\nRadarr and Sonarr",
        }),
      ),
    );
    // "/about" is Settings' About page.
    history.replaceState(null, "", "/about");
    renderApp();

    const kestrel = await screen.findByRole("region", { name: "Kestrel" });
    expect(await within(kestrel).findByText("0.2.0")).toBeInTheDocument();
    expect(within(kestrel).queryByRole("status")).not.toBeInTheDocument();
    expect(kestrel).toHaveTextContent("GPL-3.0-only");
    expect(kestrel).toHaveTextContent("14a4166");
    expect(
      screen.getByRole("heading", { level: 2, name: "About" }),
    ).toBeInTheDocument();
    expect(
      within(kestrel).getByRole("link", { name: "Kestrel 0.3.0 available" }),
    ).toHaveAttribute(
      "href",
      "https://github.com/hyprsh/kestrel/releases/tag/v0.3.0",
    );
    expect(
      within(kestrel).getByRole("link", { name: "Documentation" }),
    ).toHaveAttribute("href", "https://hyprsh.github.io/kestrel/");
    const attribution = screen.getByRole("region", { name: "Attribution" });
    expect(attribution).toHaveTextContent(
      "This product uses the TMDB API but is not endorsed or certified by TMDB.",
    );
    expect(attribution).toHaveTextContent("Metadata provided by TheTVDB.");
    expect(
      within(attribution).getByRole("img", { name: "TMDB" }),
    ).toBeInTheDocument();
    expect(
      within(attribution).getByRole("link", { name: "TMDB" }),
    ).toHaveAttribute("href", "https://www.themoviedb.org");
    const shortcuts = screen.getByRole("region", {
      name: "Keyboard shortcuts",
    });
    expect(
      within(shortcuts)
        .getAllByRole("definition")
        .map((d) => d.textContent),
    ).toContain(
      "Open the command menu: jump to a Title or screen, add a Title, run an action",
    );
    expect(within(shortcuts).getAllByRole("term")).toHaveLength(5);

    await userEvent.click(screen.getByRole("button", { name: "Show Notices" }));
    expect(await screen.findByLabelText("Notices text")).toHaveTextContent(
      "Radarr and Sonarr",
    );
  });

  it("says the check is off when the switch is off", async () => {
    server.use(
      on(getAbout, ({ response }) =>
        response(200).json(about({ check_github_updates: false })),
      ),
    );
    // "/about" is Settings' About page.
    history.replaceState(null, "", "/about");
    renderApp();

    expect(await screen.findByText(/the check is off/i)).toBeInTheDocument();
  });
});

describe("About while loading", () => {
  it("shows a Skeleton in the shape of the version, announced once, until it loads", async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    server.use(
      on(getAbout, async ({ response }) => {
        await held;
        return response(200).json(about());
      }),
    );
    // "/about" is Settings' About page.
    history.replaceState(null, "", "/about");
    renderApp();
    const kestrel = await screen.findByRole("region", { name: "Kestrel" });
    expect(within(kestrel).getByRole("status")).toHaveTextContent(
      "Loading the version",
    );
    expect(within(kestrel).getByText("Licence")).toBeInTheDocument();
    expect(within(kestrel).queryByText("0.2.0")).not.toBeInTheDocument();

    await act(async () => release());
    expect(await within(kestrel).findByText("0.2.0")).toBeInTheDocument();
    expect(within(kestrel).queryByRole("status")).not.toBeInTheDocument();
  });
});
