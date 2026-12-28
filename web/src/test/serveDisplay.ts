import { server } from "./server";
import { noDisplayDeclared, displayDefaults } from "./display";
import { settingsDefaults, settingsHandlers, type Patched } from "./settings";

/**
 * Serves the settings with the given Display settings (and the ones the Config File declares), and records each PATCH of
 * them in `patched`.
 */
export function serveDisplay(
  display: Partial<Record<keyof typeof displayDefaults, unknown>> = {},
  declared: Partial<typeof noDisplayDeclared> = {},
) {
  const documents = settingsDefaults();
  documents.display = {
    ...documents.display,
    ...(display as object),
    from_config_file: { ...noDisplayDeclared, ...declared },
  };
  const patched: Patched = [];
  server.use(...settingsHandlers(documents, (...sent) => patched.push(sent)));
  return { documents, patched };
}
