import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import {
  createProfile,
  listProfiles,
  listProfileSuggestions,
  patchProfile,
} from "@contract/profiles.ts";
import type { Reply } from "@contract/route.ts";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { fakeSetup } from "../test/fakeSetup";
import { server } from "../test/server";
import {
  profile,
  profileList,
  versionDefaultsHandlers,
  type Profile,
} from "../test/profiles";
import { on } from "../test/v2";

type Suggestion = Reply<
  typeof listProfileSuggestions
>["groups"][number]["items"][number];

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const suggestion = (
  name: string,
  resolution: Suggestion["resolution"],
  language_rule: Suggestion["language_rule"],
  over: Partial<Suggestion> = {},
): Suggestion => ({
  name,
  release_family: "bluray-web",
  resolution,
  any: false,
  language_rule,
  kinds: ["movie", "series"],
  ...over,
});

/** A household with HD as its default; the server offers a few Profiles to add. */
function fakeStep(extra: Profile[] = []) {
  const sent: { method: string; body: unknown }[] = [];
  let profiles = [profile("hd-primary", "HD"), ...extra];
  const offered = [
    suggestion("HD Original", "hd", "original"),
    suggestion("Any", "hd", "primary", { any: true }),
    suggestion("4K Remux", "uhd", "primary", { release_family: "remux-web" }),
  ];
  fakeSetup({
    language: "done",
    download_client: "done",
    indexer: "done",
    root_folders: "done",
    version_defaults: "done",
  });
  server.use(
    ...versionDefaultsHandlers(),
    on(listProfiles, ({ response }) =>
      response(200).json(profileList(profiles)),
    ),
    on(listProfileSuggestions, ({ response }) => {
      const have = new Set(profiles.map((p) => p.name));
      const items = offered.filter((s) => !have.has(s.name));
      return response(200).json({
        groups: items.length
          ? [{ release_family: "bluray-web", name: "Bluray + WEB", items }]
          : [],
      });
    }),
    on(createProfile, async ({ request, response }) => {
      const body = await request.json();
      sent.push({ method: "POST", body });
      const hit = offered.find(
        (s) =>
          s.resolution === body.resolution &&
          s.any === (body.any ?? false) &&
          s.language_rule === body.language_rule,
      )!;
      const made = profile(`made-${profiles.length}`, hit.name, {
        language_rule: hit.language_rule,
        custom: true,
        any: hit.any,
        resolution: hit.resolution,
      });
      profiles = [...profiles, made];
      return response(201).json(made);
    }),
    on(patchProfile, async ({ request, params, response }) => {
      const body = await request.json();
      sent.push({ method: "PATCH", body: { key: params.key, ...body } });
      profiles = profiles.map((p) =>
        p.key === params.key ? ({ ...p, ...body } as Profile) : p,
      );
      return response(200).json(profiles.find((p) => p.key === params.key)!);
    }),
  );
  return sent;
}

const step = async () => {
  const region = await screen.findByRole("region", { name: "Profiles" });
  await within(region).findByRole("checkbox", { name: /^HD$/ });
  return region;
};

describe("the wizard Profiles step", () => {
  it("shows the default HD ticked and locked, with HD Original and Any offered unticked", async () => {
    fakeStep();
    renderApp();
    const region = await step();

    const hd = within(region).getByRole("checkbox", { name: /^HD$/ });
    expect(hd).toBeChecked();
    expect(hd).toBeDisabled();
    expect(
      within(region).getByText(/The default for Movies and Series in HD/),
    ).toBeInTheDocument(); // says why it is locked

    expect(
      within(region).getByRole("checkbox", { name: /HD Original/ }),
    ).not.toBeChecked();
    expect(
      within(region).getByRole("checkbox", { name: /^Any$/ }),
    ).not.toBeChecked();
    expect(
      within(region).queryByRole("checkbox", { name: /4K Remux/ }),
    ).not.toBeInTheDocument(); // UHD has no default
  });

  it("ticking Any imports and enables it; unticking disables it", async () => {
    const sent = fakeStep();
    renderApp();
    const region = await step();

    await userEvent.click(
      within(region).getByRole("checkbox", { name: /^Any$/ }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "POST",
          body: {
            release_family: "bluray-web",
            resolution: "hd",
            any: true,
            language_rule: "primary",
          },
        },
      ]),
    );
    await waitFor(() =>
      expect(
        within(region).getByRole("checkbox", { name: /^Any$/ }),
      ).toBeChecked(),
    );

    await userEvent.click(
      within(region).getByRole("checkbox", { name: /^Any$/ }),
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        method: "PATCH",
        body: { key: "made-1", enabled: false },
      }),
    );
    await waitFor(() =>
      expect(
        within(region).getByRole("checkbox", { name: /^Any$/ }),
      ).not.toBeChecked(),
    );

    await userEvent.click(
      within(region).getByRole("checkbox", { name: /^Any$/ }),
    );
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        method: "PATCH",
        body: { key: "made-1", enabled: true },
      }),
    );
  });

  it("lists a Profile the household disabled, unticked, and ticking it enables it again", async () => {
    const sent = fakeStep([
      profile("hd-original", "HD Original", {
        enabled: false,
        language_rule: "original",
      }),
    ]);
    renderApp();
    const region = await step();

    const box = within(region).getByRole("checkbox", { name: /HD Original/ });
    expect(box).not.toBeChecked();
    expect(
      within(region).getAllByRole("checkbox", { name: /HD Original/ }),
    ).toHaveLength(1); // not also suggested
    await userEvent.click(box);
    await waitFor(() =>
      expect(sent).toEqual([
        { method: "PATCH", body: { key: "hd-original", enabled: true } },
      ]),
    );
    await waitFor(() =>
      expect(
        within(region).getByRole("checkbox", { name: /HD Original/ }),
      ).toBeChecked(),
    );
  });

  it("starts the full Suggested list open inside the wizard instead of linking to Settings", async () => {
    const sent = fakeStep();
    renderApp();
    const region = await step();
    expect(
      within(region).queryByRole("link", { name: /More/ }),
    ).not.toBeInTheDocument();

    const suggested = await within(region).findByRole("region", {
      name: "Suggested",
    });
    expect(
      within(region).getByRole("button", { name: "Suggested" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(within(suggested).getByText("4K Remux")).toBeInTheDocument(); // the one for a resolution with no default
    await userEvent.click(
      within(suggested).getByRole("button", { name: "Add 4K Remux" }),
    );
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: "POST",
          body: {
            release_family: "remux-web",
            resolution: "uhd",
            any: false,
            language_rule: "primary",
          },
        },
      ]),
    );
  });

  it("names the Primary Language picked in the Language step, before it is saved, on the Primary recipes", async () => {
    fakeStep();
    fakeSetup({
      language: "todo",
      download_client: "done",
      indexer: "done",
      root_folders: "done",
      version_defaults: "done",
    });
    renderApp();
    const region = await step();
    const suggested = within(
      await within(region).findByRole("region", { name: "Suggested" }),
    );
    expect(
      suggested.getAllByTitle("Primary Language: English")[0],
    ).toHaveTextContent("English");
    expect(
      suggested.getByTitle("Follows each Title’s Original Language"),
    ).toHaveTextContent("Original");

    await userEvent.selectOptions(
      await screen.findByLabelText("Primary Language"),
      "de",
    );
    expect(suggested.getAllByTitle("Primary Language: German")).toHaveLength(2);
    expect(
      suggested.queryByTitle("Primary Language: English"),
    ).not.toBeInTheDocument();
  });
});
