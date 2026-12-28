import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "../App";
import { sabnzbd } from "../test/handlers";
import { server } from "../test/server";
import { listPluginInstances, listPlugins } from "@contract/plugins.ts";
import { on } from "../test/v2";
import type { PluginInstance, PluginManifest } from "../api/queries";

type Instance = PluginInstance;

const jellyfin: PluginManifest = {
  id: "jellyfin",
  name: "Jellyfin",
  contract: "media_server.v1",
  version: "1",
  capabilities: {},
  fields: [
    {
      key: "url",
      label: "URL",
      type: "url",
      required: true,
      default: null,
      help: "",
      options: [],
      live: false,
    },
    {
      key: "api_key",
      label: "API key",
      type: "secret",
      required: true,
      default: null,
      help: "",
      options: [],
      live: false,
    },
  ],
};

const stored: Instance = {
  id: 7,
  contract: "media_server.v1",
  plugin_id: "jellyfin",
  name: "Living room",
  enabled: true,
  priority: 0,
  config: { url: "http://jellyfin:8096" },
  secrets_set: ["api_key"],
  from_config_file: false,
  enabled_declared: false,
  last_check: null,
};

describe("Settings media servers", () => {
  const open = async (items: Instance[]) => {
    server.use(
      on(listPlugins, ({ response }) =>
        response(200).json({ items: [sabnzbd, jellyfin], next_cursor: null }),
      ),
      on(listPluginInstances, ({ response }) =>
        response(200).json({ items, next_cursor: null }),
      ),
    );
    render(
      <App
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(
      await screen.findByRole("link", { name: "Media servers" }),
    );
    return within(await screen.findByRole("region", { name: "Media servers" }));
  };

  it("lists the media servers as rows and opens the form only for Edit or Add", async () => {
    const section = await open([
      stored,
      {
        ...stored,
        id: 8,
        name: "Den",
        enabled: false,
        from_config_file: true,
        enabled_declared: true,
      },
    ]);
    const rows = await section.findAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Living roomJellyfinEdit$/),
      expect.stringMatching(/^Den DeclaredJellyfinEdit$/),
    ]);
    expect(section.getByLabelText("Living room enabled")).toBeChecked();
    expect(section.getByLabelText("Den enabled")).toBeDisabled();
    expect(section.queryByRole("form")).not.toBeInTheDocument();

    await userEvent.click(
      section.getByRole("button", { name: "Edit Living room" }),
    );
    const form = within(
      await section.findByRole("form", { name: "Living room" }),
    );
    expect(form.getByLabelText("URL")).toHaveValue("http://jellyfin:8096");
    expect(form.getByLabelText("API key")).toHaveValue("");
    await userEvent.click(form.getByRole("button", { name: "Cancel" }));
    expect(section.queryByRole("form")).not.toBeInTheDocument();

    await userEvent.click(
      section.getByRole("button", { name: "Add Media Server" }),
    );
    expect(
      await section.findByRole("form", { name: "New media server" }),
    ).toBeInTheDocument();
  });
});
