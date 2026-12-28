import * as contract from "../api/contract/auth.ts";
import { invalidFields, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import type { ConfigFile } from "../settings/config-file.ts";
import type { Documents } from "../settings/documents.ts";
import { type Accounts, minPasswordLength, tooShort } from "./accounts.ts";
import { completeSetup, setupState } from "./setup.ts";

export interface AuthDeps {
  store: Store;
  documents: Documents;
  accounts: Accounts;
  configFile: ConfigFile;
}

function checkPassword(field: string, password: string): void {
  if (tooShort(password))
    throw invalidFields([
      {
        field,
        code: "too_short",
        message: `password must be at least ${minPasswordLength} characters`,
      },
    ]);
}

export function authHandlers({
  store,
  documents,
  accounts,
  configFile,
}: AuthDeps): Handler[] {
  return [
    handle(contract.getSetup, () => setupState(store, documents)),
    handle(contract.createAccount, ({ body, request, client, headers }) => {
      configFile.refuse("account");
      const username = body.username.trim();
      if (!username)
        throw invalidFields([
          {
            field: "username",
            code: "required",
            message: "username is required",
          },
        ]);
      checkPassword("password", body.password);
      if (!accounts.create(username, body.password))
        throw new Problem(409, "conflict", "an account already exists");
      headers.append(
        "Set-Cookie",
        accounts.startSession(accounts.connection(request, client).secure),
      );
      return {
        username,
        role: "admin" as const,
        method: "session" as const,
        proxy_user: null,
        from_config_file: false,
      };
    }),
    handle(contract.completeSetup, () => {
      const missing = Object.entries(
        setupState(store, documents).sections,
      ).filter(([, state]) => state !== "done");
      if (missing.length) {
        const errors = missing.map(([name]) => ({
          field: `sections.${name}`,
          code: "todo",
          message: `${name} is not set up yet`,
        }));
        throw new Problem(
          422,
          "validation",
          "setup is not finished: some sections are missing",
          { errors },
        );
      }
      completeSetup(documents);
    }),
    handle(contract.login, async ({ body, request, client, headers }) => {
      if (!accounts.account())
        throw new Problem(
          401,
          "setup_required",
          "create the admin account first",
        );
      headers.append(
        "Set-Cookie",
        await accounts.login(
          request,
          client,
          body.username.trim(),
          body.password,
        ),
      );
    }),
    // These two come after the guard's own renewal of the cookie, and the later Set-Cookie wins.
    handle(contract.logout, ({ request, client, headers }) =>
      headers.set("Set-Cookie", accounts.logout(request, client)),
    ),
    handle(contract.logoutEverywhere, ({ request, client, headers }) =>
      headers.set("Set-Cookie", accounts.logoutEverywhere(request, client)),
    ),
    handle(contract.getMe, ({ principal }) => ({
      username: accounts.account()!.username,
      role: "admin" as const,
      method: principal!.method,
      proxy_user: principal!.method === "proxy" ? principal!.name : null,
      from_config_file: configFile.declares("account"),
    })),
    handle(contract.changePassword, async ({ body, request }) => {
      configFile.refuse("account");
      if (!(await accounts.verify(body.current_password)))
        throw invalidFields([
          {
            field: "current_password",
            code: "incorrect",
            message: "current password is incorrect",
          },
        ]);
      checkPassword("new_password", body.new_password);
      accounts.change(accounts.account()!.username, body.new_password, request);
    }),
    handle(contract.getApiKey, () => {
      const key = accounts.apiKey();
      return {
        prefix: key.prefix,
        created_at: key.createdAt === null ? null : iso(key.createdAt),
        from_environment: key.fromEnvironment,
      };
    }),
    handle(contract.createApiKey, () => ({ key: accounts.createApiKey() })),
  ];
}
