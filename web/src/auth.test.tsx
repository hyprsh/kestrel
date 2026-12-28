import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "bun:test";
import { App } from "./App";
import { server } from "./test/server";
import { fakeSetup } from "./test/fakeSetup";
import {
  changePassword,
  createAccount,
  getMe,
  login,
  logout,
  logoutEverywhere,
} from "@contract/auth.ts";
import { on } from "./test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

const me = {
  username: "admin",
  role: "admin",
  method: "session",
  proxy_user: null,
  from_config_file: false,
} as const;

const body = (status: number, code: string) => ({
  type: "about:blank",
  title: "x",
  status,
  code,
  detail: code,
});

/** The server state machine the SPA talks to: fresh, then logged out, then logged in. */
function fakeServer(initial: "fresh" | "logged-out" | "logged-in") {
  let state = initial;
  if (initial === "fresh")
    fakeSetup({
      language: "done",
      download_client: "done",
      indexer: "done",
      root_folders: "done",
      version_defaults: "done",
    });
  const calls: { path: string; body?: unknown }[] = [];
  server.use(
    on(getMe, ({ response }) =>
      state === "fresh"
        ? response("default").json(body(401, "setup_required"), { status: 401 })
        : state === "logged-out"
          ? response("default").json(body(401, "unauthenticated"), {
              status: 401,
            })
          : response(200).json(me),
    ),
    on(createAccount, async ({ request, response }) => {
      calls.push({ path: "setup/account", body: await request.json() });
      state = "logged-in";
      return response(201).json(me);
    }),
    on(login, async ({ request, response }) => {
      const sent = (await request.json()) as { password: string };
      calls.push({ path: "login", body: sent });
      if (sent.password === "throttled!")
        return response("default").json(body(429, "rate_limited"), {
          status: 429,
          headers: { "Retry-After": "42" },
        });
      if (sent.password !== "correct horse")
        return response("default").json(body(401, "unauthenticated"), {
          status: 401,
        });
      state = "logged-in";
      return response(204).empty();
    }),
    on(logout, ({ response }) => {
      calls.push({ path: "logout" });
      state = "logged-out";
      return response(204).empty();
    }),
    on(logoutEverywhere, ({ response }) => {
      calls.push({ path: "logout-everywhere" });
      state = "logged-out";
      return response(204).empty();
    }),
    on(changePassword, async ({ request, response }) => {
      const sent = (await request.json()) as { current_password: string };
      calls.push({ path: "password", body: sent });
      return sent.current_password === "correct horse"
        ? response(204).empty()
        : response("default").json(body(422, "validation"), { status: 422 });
    }),
  );
  return calls;
}

describe("the login form", () => {
  it("has the phone keyboard leave the username as typed", async () => {
    fakeServer("logged-out");
    renderApp();

    expect(await screen.findByLabelText("Username")).toHaveAttribute(
      "autocapitalize",
      "none",
    );
  });
});

describe("the wizard Account step", () => {
  it("is what a fresh instance shows, and creating the account logs the admin in and carries on to the next section", async () => {
    const calls = fakeServer("fresh");
    renderApp();

    expect(
      await screen.findByRole("heading", { name: /account/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveValue("admin");
    expect(screen.getByLabelText("Username")).toHaveAttribute(
      "autocapitalize",
      "none",
    );
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument(); // no shell until there is an account

    await userEvent.type(screen.getByLabelText("Password"), "correct horse");
    await userEvent.type(
      screen.getByLabelText("Confirm password"),
      "correct horse",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Create Account" }),
    );

    expect(
      await screen.findByRole("heading", { name: /download client/i }),
    ).toBeInTheDocument(); // the wizard's next section
    await userEvent.click(screen.getByRole("button", { name: "Finish Setup" }));
    expect(await screen.findByRole("navigation")).toBeInTheDocument();
    expect(calls).toEqual([
      {
        path: "setup/account",
        body: { username: "admin", password: "correct horse" },
      },
    ]);
  });

  it("checks the password before sending anything", async () => {
    const calls = fakeServer("fresh");
    renderApp();
    await userEvent.type(await screen.findByLabelText("Password"), "short");
    await userEvent.type(screen.getByLabelText("Confirm password"), "short");
    await userEvent.click(
      screen.getByRole("button", { name: "Create Account" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/at least 8/i);

    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "long enough pw");
    await userEvent.click(
      screen.getByRole("button", { name: "Create Account" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/do not match/i);
    expect(calls).toEqual([]);
  });
});

describe("the login card", () => {
  it("shows for a logged-out browser and opens the app on success", async () => {
    const calls = fakeServer("logged-out");
    renderApp();

    await userEvent.type(await screen.findByLabelText("Username"), "admin");
    await userEvent.type(
      screen.getByLabelText("Password"),
      "correct horse{Enter}",
    ); // Enter submits
    expect(await screen.findByRole("navigation")).toBeInTheDocument();
    expect(calls).toEqual([
      { path: "login", body: { username: "admin", password: "correct horse" } },
    ]);
  });

  it("says so on a wrong password", async () => {
    fakeServer("logged-out");
    renderApp();
    await userEvent.type(await screen.findByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Password"), "nope nope{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wrong username or password",
    );
  });

  it("tells how long to wait when throttled", async () => {
    fakeServer("logged-out");
    renderApp();
    await userEvent.type(await screen.findByLabelText("Username"), "admin");
    await userEvent.type(
      screen.getByLabelText("Password"),
      "throttled!{Enter}",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Too many attempts. Try again in 42 s",
    );
  });

  it("points to the container command for a forgotten password", async () => {
    fakeServer("logged-out");
    renderApp();
    expect(
      await screen.findByText(/kestrel reset-password/),
    ).toBeInTheDocument();
  });
});

describe("logging out", () => {
  it("Log Out in the command menu returns to the login card", async () => {
    const calls = fakeServer("logged-in");
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: /^Search or Add \(/ }),
    );
    await userEvent.click(
      await screen.findByRole("option", { name: /^Log Out/ }),
    );
    expect(
      await screen.findByRole("button", { name: "Log In" }),
    ).toBeInTheDocument();
    expect(calls).toEqual([{ path: "logout" }]);
  });
});

describe("Settings", () => {
  const openSettings = async () => {
    renderApp();
    await userEvent.click(
      await screen.findByRole("button", { name: "Settings" }),
    );
    await userEvent.click(await screen.findByRole("link", { name: "Account" }));
  };

  it("has a jump list and an Account section", async () => {
    fakeServer("logged-in");
    await openSettings();
    const jump = screen.getByRole("navigation", { name: /settings sections/i });
    expect(jump).toHaveTextContent("Account");
    expect(
      screen.getByRole("heading", { name: "Account" }),
    ).toBeInTheDocument();
  });

  it("changes the password", async () => {
    const calls = fakeServer("logged-in");
    await openSettings();
    await userEvent.type(
      screen.getByLabelText("Current password"),
      "correct horse",
    );
    await userEvent.type(
      screen.getByLabelText("New password"),
      "brand new pass",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Change Password" }),
    );
    expect(await screen.findByText(/password changed/i)).toBeInTheDocument();
    expect(calls).toEqual([
      {
        path: "password",
        body: {
          current_password: "correct horse",
          new_password: "brand new pass",
        },
      },
    ]);
  });

  it("reports a wrong current password", async () => {
    fakeServer("logged-in");
    await openSettings();
    await userEvent.type(screen.getByLabelText("Current password"), "wrong");
    await userEvent.type(
      screen.getByLabelText("New password"),
      "brand new pass",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Change Password" }),
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("logs out from a Log Out row on the Account page", async () => {
    const calls = fakeServer("logged-in");
    await openSettings();
    const account = await screen.findByRole("region", { name: "Account" });
    await userEvent.click(
      within(account).getByRole("button", { name: "Log Out" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Log In" }),
      ).toBeInTheDocument(),
    );
    expect(calls).toEqual([{ path: "logout" }]);
  });

  it("logs out everywhere", async () => {
    const calls = fakeServer("logged-in");
    await openSettings();
    await userEvent.click(
      screen.getByRole("button", { name: "Log Out Everywhere" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Log In" }),
      ).toBeInTheDocument(),
    );
    expect(calls).toEqual([{ path: "logout-everywhere" }]);
  });
});
