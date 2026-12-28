# Design

The web UI is moving to shadcn on Base UI, preset `b1VlIttI`, and its look and feel may change. Moved components are in `web/src/components`; the command menu, action bar, charts and month view still use `@hyprsh/design`. The layout rules are at the top of `web/src/layout/conventions.ts`, enforced by `make lint-web`.

## Judgement calls

- Interface text uses the words in `docs/PRODUCT.md`, so the screen and the docs name things the same way.
- One helper per job. `src/loading.tsx` does delayed loading and `src/poster.tsx` the poster sizes. Search before writing a helper, because a second copy drifts from the first.
- Replacing a component keeps every behaviour the screen had: keyboard shortcuts, accessible names and visuals the task does not mention. A user notices what vanished.
- A `role="option"` or listbox row holds no focusable control. Delegate clicks from the list, so Tab keeps one stop and `aria-activedescendant` stays valid.
- Rows with their own layout, actions or status are an entity list. A plain `ul` is for prose lists and small groups, such as file names or buttons.
- A change stays in its task's area. Call out any edit elsewhere in the pull request.
