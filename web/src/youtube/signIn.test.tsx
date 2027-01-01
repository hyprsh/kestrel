import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { server } from "../test/server";
import {
  settingsDefaults,
  settingsHandlers,
  type Patched,
  type SettingsDocuments,
} from "../test/settings";
import { YouTubeSignInForm } from "./SignIn";

function show(youtube: SettingsDocuments["youtube"]) {
  const patched: Patched = [];
  server.use(
    ...settingsHandlers({ ...settingsDefaults(), youtube }, (...sent) =>
      patched.push(sent),
    ),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <YouTubeSignInForm />
    </QueryClientProvider>,
  );
  return patched;
}

describe("YouTube sign-in", () => {
  it("warns, takes a file, saves it and shows it no more", async () => {
    const patched = show({ state: "none", accepted_at: null });
    const save = await screen.findByRole("button", { name: "Save Cookies" });
    expect(save).toBeDisabled();
    expect(screen.getByText(/may ban the account/)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Cookies" }),
    ).not.toBeInTheDocument();

    await userEvent.upload(
      screen.getByLabelText("cookies.txt file"),
      new File(["a\tb"], "cookies.txt", { type: "text/plain" }),
    );
    const text = screen.getByLabelText("Text of cookies.txt");
    expect(text).toHaveValue("a\tb");
    await userEvent.click(save);

    await screen.findByText(
      "Cookies saved. YouTube has not confirmed them yet",
    );
    expect(text).toHaveValue("");
    expect(patched).toEqual([["youtube", { cookies: "a\tb" }]]);
  });

  it("says that YouTube accepts them, and removes them", async () => {
    const patched = show({
      state: "accepted",
      accepted_at: new Date().toISOString(),
    });
    await screen.findByText(/YouTube accepted them/);
    await userEvent.click(
      screen.getByRole("button", { name: "Remove Cookies" }),
    );
    expect(patched).toEqual([["youtube", { cookies: "" }]]);
  });

  it("says when YouTube no longer accepts them", async () => {
    show({ state: "rejected", accepted_at: null });
    await screen.findByText(/no longer accepts the cookies/);
  });
});
