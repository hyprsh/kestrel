import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "bun:test";
import { App } from "./App";
import { server } from "./test/server";
import { createApiKey, getApiKey, getMe } from "@contract/auth.ts";
import { reverseProxy } from "@contract/settings.ts";
import { on } from "./test/v2";

const renderApp = () =>
  render(
    <App
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );

type Proxy = { enabled: boolean; trusted_proxies: string[]; header: string };

/** A logged-in instance whose API key and reverse-proxy settings the test controls. */
function fakeSecurity(
  opts: {
    key?: { prefix: string; created_at: string; from_environment?: boolean };
    proxy?: Partial<Proxy>;
    untrusted?: boolean;
    proxyDeclared?: boolean;
  } = {},
) {
  let key = opts.key ?? null;
  let proxy: Proxy = {
    enabled: false,
    trusted_proxies: [],
    header: "Remote-User",
    ...opts.proxy,
  };
  const saved: Proxy[] = [];
  server.use(
    on(getApiKey, ({ response }) =>
      response(200).json({
        prefix: key?.prefix ?? null,
        created_at: key?.created_at ?? null,
        from_environment: key?.from_environment ?? false,
      }),
    ),
    on(createApiKey, ({ response }) => {
      key = { prefix: "kst_NEWK", created_at: "2026-10-17T12:00:00Z" };
      return response(201).json({ key: "kst_NEWKEYSHOWNONCE" });
    }),
    on(reverseProxy.get, ({ response }) =>
      response(200).json({
        ...proxy,
        untrusted: opts.untrusted
          ? [
              {
                ip: "203.0.113.9",
                value: "mallory",
                count: 3,
                last_seen: "2026-10-17T11:00:00Z",
              },
            ]
          : [],
        from_config_file: opts.proxyDeclared ?? false,
      }),
    ),
    on(reverseProxy.patch, async ({ request, response }) => {
      proxy = (await request.json()) as Proxy;
      saved.push(proxy);
      return response(200).json({
        ...proxy,
        untrusted: [],
        from_config_file: false,
      });
    }),
  );
  return saved;
}

// The API key is on the Account page, the reverse proxy on Security & Access.
const openSecurity = async (page = "Account") => {
  renderApp();
  await userEvent.click(
    await screen.findByRole("button", { name: "Settings" }),
  );
  await userEvent.click(await screen.findByRole("link", { name: page }));
  return screen.findByRole("heading", { name: page, level: 2 });
};

describe("Settings > Security", () => {
  it("is in the jump list", async () => {
    fakeSecurity();
    await openSecurity();
    expect(
      screen.getByRole("navigation", { name: /settings sections/i }),
    ).toHaveTextContent("Security & Access");
  });

  it("generates an API key, shows it once, and then only its prefix", async () => {
    const user = userEvent.setup();
    fakeSecurity();
    await openSecurity();
    expect(await screen.findByText(/no api key yet/i)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Generate API Key" }),
    );
    expect(await screen.findByText("kst_NEWKEYSHOWNONCE")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy to Clipboard" }));
    expect(await navigator.clipboard.readText()).toBe("kst_NEWKEYSHOWNONCE");
    expect(screen.getByText(/only time/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("kst_NEWKEYSHOWNONCE")).not.toBeInTheDocument();
    expect(await screen.findByText(/kst_NEWK/)).toBeInTheDocument();
  });

  it("tells the admin to copy a new key by hand when the clipboard fails", async () => {
    const user = userEvent.setup();
    fakeSecurity();
    await openSecurity();
    await userEvent.click(
      await screen.findByRole("button", { name: "Generate API Key" }),
    );
    expect(await screen.findByText("kst_NEWKEYSHOWNONCE")).toBeInTheDocument();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new Error("denied"),
    );
    await user.click(screen.getByRole("button", { name: "Copy to Clipboard" }));
    expect(await screen.findByText(/copy it manually/i)).toBeInTheDocument();
  });

  it("rotates an existing key", async () => {
    fakeSecurity({
      key: { prefix: "kst_OLDK", created_at: "2026-09-01T00:00:00Z" },
    });
    await openSecurity();
    expect(await screen.findByText(/kst_OLDK/)).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Rotate API Key" }),
    );
    expect(await screen.findByText("kst_NEWKEYSHOWNONCE")).toBeInTheDocument();
  });

  it("shows a key set from the environment and does not offer to rotate it", async () => {
    fakeSecurity({
      key: {
        prefix: "kst_ENVK",
        created_at: "2026-10-17T12:00:00Z",
        from_environment: true,
      },
    });
    await openSecurity();
    expect(await screen.findByText(/kst_ENVK/)).toBeInTheDocument();
    expect(screen.getByText(/KESTREL_API_KEY/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Rotate API Key" }),
    ).toBeDisabled();
  });

  it("saves reverse-proxy settings", async () => {
    const saved = fakeSecurity();
    await openSecurity("Security & Access");

    await userEvent.click(
      await screen.findByRole("switch", { name: /log in from the header/i }),
    );
    await userEvent.type(
      screen.getByLabelText("Trusted proxies"),
      "172.18.0.0/16{Enter}10.0.0.5",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved).toEqual([
      {
        enabled: true,
        trusted_proxies: ["172.18.0.0/16", "10.0.0.5"],
        header: "Remote-User",
      },
    ]);
  });

  it("shows reverse-proxy settings the Config File declares as read-only", async () => {
    fakeSecurity({
      proxy: { enabled: true, trusted_proxies: ["10.0.0.5"] },
      proxyDeclared: true,
    });
    await openSecurity("Security & Access");

    expect(
      await screen.findByRole("switch", { name: /log in from the header/i }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Trusted proxies")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Save" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Config File/)).toBeInTheDocument();
  });

  it("lists addresses that sent the header without being trusted", async () => {
    fakeSecurity({
      proxy: { enabled: true, trusted_proxies: ["10.0.0.5"] },
      untrusted: true,
    });
    await openSecurity("Security & Access");
    const warning = await screen.findByRole("region", { name: /untrusted/i });
    expect(within(warning).getByText(/203\.0\.113\.9/)).toBeInTheDocument();
    expect(within(warning).getByText(/mallory/)).toBeInTheDocument();
  });
});

describe("a proxy-authenticated session", () => {
  it("has no Log Out command", async () => {
    server.use(
      on(getMe, ({ response }) =>
        response(200).json({
          username: "admin",
          role: "admin",
          method: "proxy",
          proxy_user: "alice",
          from_config_file: false,
        }),
      ),
    );
    renderApp();
    await screen.findByRole("button", { name: "Settings" });
    await userEvent.click(
      screen.getByRole("button", { name: /^Search or Add \(/ }),
    );
    await screen.findByRole("dialog", { name: /command menu/i });
    expect(
      screen.queryByRole("option", { name: "Log Out" }),
    ).not.toBeInTheDocument();
  });
});
