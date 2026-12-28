import { route } from "./route.ts";
import * as s from "./schema.ts";

const section = s.oneOf("done", "todo");
export const setup = s.object({
  account_exists: s.boolean(),
  completed: s.boolean(),
  sections: s.object({
    account: section,
    language: section,
    download_client: section,
    indexer: section,
    root_folders: section,
    version_defaults: section,
  }),
});
export const me = s.object({
  username: s.string(),
  role: s.oneOf("admin"),
  method: s.oneOf("session", "proxy", "api_key"),
  proxy_user: s.nullable(s.string()),
  from_config_file: s.boolean(),
});
const credentials = s.object({ username: s.string(), password: s.string() });

export const getSetup = route({
  method: "GET",
  path: "/setup",
  operationId: "getSetup",
  summary: "Setup progress",
  public: "until_setup",
  response: setup,
});
export const createAccount = route({
  method: "POST",
  path: "/setup/account",
  operationId: "createAccount",
  summary: "Create the admin account and log in",
  public: "until_setup",
  body: credentials,
  response: me,
  status: 201,
});
export const completeSetup = route({
  method: "POST",
  path: "/setup/complete",
  operationId: "completeSetup",
  summary: "Finish setup",
});
export const login = route({
  method: "POST",
  path: "/auth/login",
  operationId: "login",
  summary: "Log in with username and password",
  public: "always",
  body: credentials,
});
export const logout = route({
  method: "POST",
  path: "/auth/logout",
  operationId: "logout",
  summary: "End the current session",
});
export const logoutEverywhere = route({
  method: "POST",
  path: "/auth/logout-everywhere",
  operationId: "logoutEverywhere",
  summary: "End every session, including this one",
});
export const getMe = route({
  method: "GET",
  path: "/auth/me",
  operationId: "getMe",
  summary: "Who is logged in",
  response: me,
});
export const changePassword = route({
  method: "POST",
  path: "/account/password",
  operationId: "changePassword",
  summary: "Change the admin password",
  body: s.object({ current_password: s.string(), new_password: s.string() }),
});
export const getApiKey = route({
  method: "GET",
  path: "/api-key",
  operationId: "getApiKey",
  summary: "The API key's prefix and age",
  response: s.object({
    prefix: s.nullable(s.string()),
    created_at: s.nullable(s.instant()),
    from_environment: s.boolean(),
  }),
});
export const createApiKey = route({
  method: "POST",
  path: "/api-key",
  operationId: "createApiKey",
  summary: "Generate or rotate the API key; it is in this answer only",
  response: s.object({ key: s.string() }),
  status: 201,
});
