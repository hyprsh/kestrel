import { acceptOffer, dismissOffer, listOffers } from "@contract/acquire.ts";
import {
  putVersion,
  removeVersion,
  listEpisodes,
  getTitle,
} from "@contract/library.ts";
import { getVersionDefaults, listProfiles } from "@contract/profiles.ts";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { detail, fakeLibrary, row, version } from "../test/library";
import { profile, profileList } from "../test/profiles";
import { server } from "../test/server";
import { chooseTitleItem, openVersionMenu } from "../test/titleHeader";
import { findToast } from "../test/toasts";
import { on } from "../test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type Call = { url: string; body?: unknown };

function fakeManage() {
  const calls: Call[] = [];
  fakeLibrary([row(1, "Paddington", "Paddington")]);
  server.use(
    on(putVersion, async ({ params, request, response }) => {
      calls.push({ url: request.url, body: await request.clone().json() });
      return response(200).json(
        params.resolution === "uhd"
          ? version(12, "4k-primary", "wanted")
          : version(11, "any-primary", "wanted"),
      );
    }),
    on(removeVersion, ({ request, response }) => {
      calls.push({ url: request.url });
      return response(204).empty();
    }),
  );
  return calls;
}

async function openPane() {
  renderApp();
  await userEvent.click(await screen.findByRole("button", { name: "Library" }));
  return screen.findByRole("region", { name: /paddington/i });
}

describe("manage Versions", () => {
  it("adds the missing Version from the Title menu, with the default Profile selected", async () => {
    const calls = fakeManage();
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });
    expect(
      within(pane).queryByRole("listitem", { name: "4K" }),
    ).not.toBeInTheDocument();

    await chooseTitleItem(pane, "Add Version…");
    const dialog = await screen.findByRole("dialog", { name: "Add Version" });
    expect(
      within(dialog).getByRole("combobox", { name: "Version" }),
    ).toHaveValue("uhd");
    expect(
      within(dialog).getByRole("combobox", { name: "Profile" }),
    ).toHaveValue("4k-primary");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toMatch(/\/titles\/1\/versions\/uhd$/);
    expect(calls[0].body).toEqual({ profile_key: "4k-primary" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Add Version" }),
      ).not.toBeInTheDocument(),
    );
  });

  const fourK = profileList([
    profile("4k-movies", "4K movies", { resolution: "uhd" }),
    profile("4k-series", "4K series", { resolution: "uhd" }),
  ]);

  it("selects a Movie's default Profile in the Add Version dropdown", async () => {
    fakeManage();
    server.use(on(listProfiles, ({ response }) => response(200).json(fourK)));
    const pane = await openPane();
    await chooseTitleItem(pane, "Add Version…");
    expect(
      await screen.findByRole("combobox", { name: "Profile" }),
    ).toHaveValue("4k-movies");
  });

  it("selects a Series' own default Profile in the Add Version dropdown", async () => {
    fakeManage();
    const dark = row(7, "Dark", "Dark", { kind: "series" });
    fakeLibrary([dark]);
    server.use(
      on(getTitle, ({ response }) =>
        response(200).json(
          detail(dark, { kind: "series", series_monitor: "all" }),
        ),
      ),
      on(listEpisodes, ({ response }) => response(200).json({ items: [] })),
      on(listProfiles, ({ response }) => response(200).json(fourK)),
      on(getVersionDefaults, ({ response }) =>
        response(200).json({
          movie: { hd: "hd-primary", uhd: "4k-movies" },
          series: { hd: "hd-primary", uhd: "4k-series" },
          from_config_file: false,
        }),
      ),
    );
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Library" }),
    );
    await chooseTitleItem(
      await screen.findByRole("region", { name: /dark/i }),
      "Add Version…",
    );
    expect(
      await screen.findByRole("combobox", { name: "Profile" }),
    ).toHaveValue("4k-series");
  });

  it("offers only the enabled Profiles of the Version it adds", async () => {
    fakeManage();
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });
    await chooseTitleItem(pane, "Add Version…");
    const dialog = await screen.findByRole("dialog", { name: "Add Version" });
    const names = within(
      within(dialog).getByRole("combobox", { name: "Profile" }),
    )
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(names).toEqual(["4K"]);
  });

  it("shows a refused Profile as the Profile field error", async () => {
    fakeManage();
    server.use(
      on(putVersion, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "invalid",
            status: 422,
            detail: "invalid",
            code: "invalid",
            errors: [
              {
                field: "profile_key",
                code: "invalid",
                message: "That Profile is disabled",
              },
            ],
          },
          { status: 422 },
        ),
      ),
    );
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });
    await chooseTitleItem(pane, "Add Version…");
    const dialog = await screen.findByRole("dialog", { name: "Add Version" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(
      await within(dialog).findByText(/That Profile is disabled/),
    ).toBeInTheDocument();
  });

  it("switches a Version to another Profile of its resolution", async () => {
    const calls = fakeManage();
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });

    await openVersionMenu(pane, "HD");
    await userEvent.click(
      screen.getByRole("menuitem", { name: /Switch Profile…/ }),
    );
    const dialog = screen.getByRole("dialog", { name: "Switch Profile" });
    await userEvent.selectOptions(
      within(dialog).getByRole("combobox", { name: "Profile" }),
      "Any",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Switch" }),
    );

    await screen.findByRole("region", { name: /paddington/i });
    expect(calls.map((c) => c.body)).toEqual([{ profile_key: "any-primary" }]);
  });

  it("removes a Version without deleting files unless ticked", async () => {
    const calls = fakeManage();
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });

    await openVersionMenu(pane, "HD");
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Remove Version…" }),
    );
    let confirm = screen.getByRole("alertdialog", { name: "Remove Version" });
    expect(
      within(confirm).getByRole("checkbox", { name: "Also delete files" }),
    ).not.toBeChecked();
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Remove" }),
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toContain("delete_files=false");
    expect(await findToast("Version removed")).toBeInTheDocument();
    expect(
      screen.queryByRole("alertdialog", { name: "Remove Version" }),
    ).not.toBeInTheDocument();

    await openVersionMenu(pane, "HD");
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Remove Version…" }),
    );
    confirm = screen.getByRole("alertdialog", { name: "Remove Version" });
    await userEvent.click(
      within(confirm).getByRole("checkbox", { name: "Also delete files" }),
    );
    await userEvent.click(
      within(confirm).getByRole("button", { name: "Remove" }),
    );
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].url).toContain("delete_files=true");
  });

  it("closes the dialog on confirm and says in a Toast why removing a Version failed", async () => {
    fakeManage();
    server.use(
      on(removeVersion, ({ response }) =>
        response("default").json(
          {
            type: "about:blank",
            title: "x",
            status: 500,
            code: "internal",
            detail: "disk offline",
          },
          { status: 500 },
        ),
      ),
    );
    const pane = await openPane();
    await within(pane).findByRole("listitem", { name: "HD" });

    await openVersionMenu(pane, "HD");
    await userEvent.click(
      screen.getByRole("menuitem", { name: "Remove Version…" }),
    );
    await userEvent.click(
      within(
        screen.getByRole("alertdialog", { name: "Remove Version" }),
      ).getByRole("button", { name: "Remove" }),
    );

    expect(
      await findToast("Could not remove the Version: disk offline"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("alertdialog", { name: "Remove Version" }),
    ).not.toBeInTheDocument();
  });

  it("shows the original-language offer as a tag on its Version card, which accepts or dismisses it", async () => {
    const sent: string[] = [];
    const r = row(1, "Paddington", "Paddington");
    fakeLibrary([r]);
    const held = {
      title_id: 1,
      title: "Paddington",
      has_poster: false,
      version_id: 11,
      resolution: "hd" as const,
      profile_key: "hd-primary",
      found_at: "2026-10-18T09:30:00Z",
      dismissed: false,
    };
    const release = {
      name: "Paddington.2014.1080p.BluRay.x264-GRP",
      indexer: "Alpha",
      score: 92,
      size: 1,
      published_at: null,
      season: null,
      pack: false,
      episodes: [],
    };
    server.use(
      on(listOffers, ({ response }) =>
        response(200).json({ items: [{ ...held, releases: [release] }] }),
      ),
      on(acceptOffer, ({ params, response }) => {
        sent.push(`accept ${params.id}/${params.resolution}`);
        return response(200).json({ grab_ids: [], failed: 0 });
      }),
      on(dismissOffer, ({ params, response }) => {
        sent.push(`dismiss ${params.id}/${params.resolution}`);
        return response(204).empty();
      }),
    );
    const pane = await openPane();

    await userEvent.click(
      within(
        await within(pane).findByRole("listitem", { name: "HD" }),
      ).getByRole("button", { name: "Original Offer" }),
    ); // the tag on the Version's card opens it
    const offer = await screen.findByRole("dialog", { name: /Original Offer/ });
    expect(
      await within(offer).findByText(
        "An HD release in the original language only is available · Score 92",
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      within(offer).getByRole("button", { name: "Dismiss" }),
    );
    await waitFor(() => expect(sent).toEqual(["dismiss 1/hd"]));
    await userEvent.click(
      within(offer).getByRole("button", { name: "Accept" }),
    );
    await waitFor(() => expect(sent).toEqual(["dismiss 1/hd", "accept 1/hd"]));
  });
});
