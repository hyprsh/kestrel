import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/**
 * Opens a screen from the shell: its button in the top bar or the tab bar, else its item under More (a menu on a desktop,
 * a screen on a phone).
 */
export async function goTo(name: string) {
  // "Home, 2 need attention", "Health, All checks OK".
  const is = (n: string) => n === name || n.startsWith(`${name}, `);
  const bar = await screen.findByRole("navigation", { name: "Screens" });
  const here = within(bar).queryByRole("button", { name: is });
  if (here) return userEvent.click(here);
  await userEvent.click(
    within(bar).getByRole("button", { name: /^More(,|$)/ }),
  );
  const menu = screen.queryByRole("menu", { name: "More" });
  await userEvent.click(
    menu
      ? await within(menu).findByRole("menuitem", { name: is })
      : await within(screen.getByRole("main")).findByRole("button", {
          name: is,
        }),
  );
}
