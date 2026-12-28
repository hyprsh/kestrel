import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const menu = /^Menu($|,)/;

/** Opens a screen from the shell: its rail button, or on a phone its row in the Menu. */
export async function goTo(name: string) {
  const button = await screen.findByRole("button", {
    name: (n) => n === name || menu.test(n),
  });
  await userEvent.click(button);
  if (!menu.test(button.getAttribute("aria-label") ?? "")) return;
  await userEvent.click(
    within(await screen.findByRole("dialog", { name: "Menu" })).getByRole(
      "button",
      { name },
    ),
  );
}
