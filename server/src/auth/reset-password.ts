import { openStore } from "../db/store.ts";
import { createDocuments } from "../settings/documents.ts";
import type { Config } from "../config.ts";
import { createAccounts, minPasswordLength, tooShort } from "./accounts.ts";

/**
 * `kestrel reset-password [--password-stdin]`. It opens the config dir itself, so it works while the server runs, and
 * ends every session.
 */
export async function resetPassword(
  config: Config,
  args: string[],
  input: () => Promise<string> = () => readPassword(args),
): Promise<void> {
  // The password of a declared account comes from its variable on every start, so a reset would not last. The file is
  // only read: the shell running this may not have the variable.
  if (config.configFile) {
    const file = Bun.YAML.parse(await Bun.file(config.configFile).text()) as {
      account?: { password_env?: string };
    } | null;
    if (file?.account) {
      throw new Error(
        `the account is declared in the Config File ${config.configFile}: set the new password in ${file.account.password_env} and restart Kestrel`,
      );
    }
  }
  const password = await input();
  if (tooShort(password))
    throw new Error(
      `password must be at least ${minPasswordLength} characters`,
    );
  const store = openStore(config.configDir);
  try {
    const accounts = createAccounts({
      store,
      documents: createDocuments(store),
      baseUrl: config.baseUrl,
    });
    const account = accounts.account();
    if (!account)
      throw new Error("no account exists yet: create it in the web UI first");
    accounts.change(account.username, password);
    // Requesters' sessions too.
    store.db.run("DELETE FROM sessions");
  } finally {
    store.close();
  }
}

async function readPassword(args: string[]): Promise<string> {
  if (args.includes("--password-stdin")) {
    const line = (await Bun.stdin.text()).split("\n")[0]!.replace(/\r$/, "");
    if (!line) throw new Error("no password on stdin");
    return line;
  }
  if (!process.stdin.isTTY)
    throw new Error(
      "stdin is not a terminal: use --password-stdin, or run with docker exec -it",
    );
  const first = await ask("New password: ");
  if ((await ask("Repeat it: ")) !== first)
    throw new Error("the passwords differ");
  return first;
}

// Reads a line from the terminal without showing it.
function ask(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let typed = "";
    const done = () => {
      process.stdin.off("data", read);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    };
    const read = (chunk: Buffer) => {
      for (const char of chunk.toString()) {
        if (char === "\r" || char === "\n") return (done(), resolve(typed));
        // Ctrl-C and Ctrl-D.
        if (char === "\u0003" || char === "\u0004")
          return (done(), reject(new Error("cancelled")));
        typed =
          char === "\u007f" || char === "\b"
            ? typed.slice(0, -1)
            : typed + char;
      }
    };
    process.stdin.on("data", read);
  });
}
