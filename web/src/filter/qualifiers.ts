// What a screen's qualifier table adds to a `Qualifier` (name, help, values or suggestions,
// excludable): a label, and for each value a label and a description, which the Filter and Sort
// buttons (layout/FilterButton) show. The grammar itself is in query.ts.
import type { Qualifier } from "./query";

/** How a menu shows one value of a qualifier; without a label the value itself is shown. */
type ValueText = { label?: string; description?: string };

/** A qualifier a screen understands. With a `label` it is also in the Filter or Sort button's menu. */
export type Facet = Qualifier & {
  /** The menu's name, plural for a list ("States"); no label, no menu. */
  label?: string;
  /** A menu that picks one value, like a sort: the label of the row that means no `name:` at all. */
  single?: string;
  /** A filter whose values are steps of one scale ("at least 10 GB", "at least 50 GB"): choosing one in the menu takes the place of the other. */
  steps?: boolean;
  /** Values the field takes and suggests but the filter menu does not list, such as groups a View already stands for. */
  unlisted?: readonly string[];
  /** Labels and descriptions of the values, by value. */
  options?: Readonly<Record<string, ValueText>>;
};

/** `kind:` as the screens that list Titles take it: Movies or Series. */
export const kindQualifier = (excludable = false): Facet => ({
  name: "kind",
  help: "Movies or Series",
  values: ["movie", "series"],
  excludable,
});

/** `resolution:` keeps what has an HD or a 4K Version. */
export const resolutionQualifier = (text: {
  help: string;
  label?: string;
  excludable?: boolean;
}): Facet => ({
  name: "resolution",
  help: text.help,
  label: text.label,
  excludable: text.excludable,
  values: ["hd", "uhd"],
  options: { hd: { label: "HD" }, uhd: { label: "4K" } },
});
