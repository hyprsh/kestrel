import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { ProviderKeysForm } from "./ProviderKeys";
import { server } from "../test/server";
import {
  settingsDefaults,
  settingsHandlers,
  type Patched,
} from "../test/settings";

/** Serves the settings with a TMDB override or without one, and collects what is sent. */
function serve(tmdbSet: boolean) {
  const documents = settingsDefaults();
  documents.metadata.tmdb_api_key_set = tmdbSet;
  const patched: Patched = [];
  server.use(...settingsHandlers(documents, (...sent) => patched.push(sent)));
  return patched;
}

const renderForm = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ProviderKeysForm />
    </QueryClientProvider>,
  );

describe("Provider keys", () => {
  it("saves a typed key and sends nothing for the one left empty", async () => {
    const patched = serve(false);
    renderForm();

    await userEvent.type(
      await screen.findByLabelText("TMDB API key"),
      " my-key ",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save Keys" }));

    await screen.findByRole("button", { name: "Remove TMDB Override" });
    expect(patched).toEqual([["metadata", { tmdb_api_key: "my-key" }]]);
  });

  it("removes an override by sending an empty key", async () => {
    const patched = serve(true);
    renderForm();

    await userEvent.click(
      await screen.findByRole("button", { name: "Remove TMDB Override" }),
    );

    expect(patched).toEqual([["metadata", { tmdb_api_key: "" }]]);
  });
});
