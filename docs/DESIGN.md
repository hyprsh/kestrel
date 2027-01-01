# Design

The web UI is shadcn on Base UI, preset `b1VlIttI`. The components are in `web/src/components`, the theme tokens in `web/src/theme.css`. The layout rules are at the top of `web/src/layout/conventions.ts`, enforced by `bun run lint`.

## Judgement calls

- Interface text uses the words below, so the screen and the docs name things the same way.
- One helper per job. `src/loading.tsx` does delayed loading and `src/poster.tsx` the poster sizes. Search before writing a helper, because a second copy drifts from the first.
- Replacing a component keeps every behaviour the screen had: keyboard shortcuts, accessible names and visuals the task does not mention. A user notices what vanished.
- A `role="option"` or listbox row holds no focusable control. Delegate clicks from the list, so Tab keeps one stop and `aria-activedescendant` stays valid.
- Rows with their own layout, actions or status are an entity list. A plain `ul` is for prose lists and small groups, such as file names or buttons.
- A change stays in its task's area. Call out any edit elsewhere in the pull request.

## Words

Use these on screen, in the docs and in the code. `docs/guide/concepts.md` explains them.

- **Title**: a **Movie** or a **Series** that Kestrel tracks. Not "item", "media" or "show".
- **Version**: one copy of a Title, **HD** or **4K**. Not "Slot".
- **Profile**: the quality and language a Version aims for. Say "4K", not "UHD".
- **Release**: what an indexer offers. A **Grab** hands one to the download client; an **Import** files what came down.
- **Wanted**: a released Version with no file.
- **Channel**: a YouTube channel in the Library, its playlists as seasons. Not a Title. A show you name instead of a channel is filed the same way.
- **Follow**: have Kestrel look for new videos in a channel or playlist and download them by itself; **Unfollow** ends it. Not "subscribe" or "monitor".
- **Album**: a record by an **Artist**, with its tracks. Not a Title: no Versions and no Profile. The Library calls them all **Music**.
- **Root folder**: where a kind's Titles are filed. Not "Folder".
- **Trash**: where Free up space keeps what it deleted for 7 days. TRaSH, the guides, is always written so.
- **Request**: someone's ask for a Title.
- **Member**: a person of the household, learned from their media server profile. **Play**: one viewing by a Member, or their mark that they watched it.
