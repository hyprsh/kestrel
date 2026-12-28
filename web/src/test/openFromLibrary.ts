import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goTo } from "./goTo";

/** Opens a Title's page from the Library's list: the first row, or the first one named `name`. */
export async function openFromLibrary(name: RegExp | string = /./) {
  await goTo("Library");
  const list = await screen.findByRole("listbox", { name: "Library" });
  const options = await within(list).findAllByRole("option", {
    name: typeof name === "string" ? new RegExp(name, "i") : name,
  });
  await userEvent.click(options[0]);
}
