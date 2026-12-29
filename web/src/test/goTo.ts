import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** Opens a screen from the shell: its sidebar button, or on a phone its tab or its row under More. */
export async function goTo(name: string) {
  // "Home, 2 need attention", "Health · All checks OK", "Health, All checks OK".
  const is = (n: string) =>
    n === name || n.startsWith(`${name}, `) || n.startsWith(`${name} · `);
  const bar = await screen.findByRole("navigation", { name: "Screens" });
  const more = within(bar).queryByRole("button", { name: "More" });
  // Only a phone has More, and only its bar lacks screens; the sidebar's Health item arrives with the verdict.
  if (!more || within(bar).queryByRole("button", { name: is }))
    return userEvent.click(
      await within(bar).findByRole("button", { name: is }),
    );
  await userEvent.click(more);
  await userEvent.click(
    await within(screen.getByRole("main")).findByRole("button", { name: is }),
  );
}
