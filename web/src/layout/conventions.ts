// The layout module and the chrome check (hyprsh/kestrel#205). Read this before adopting a screen.
//
// WHAT THE MODULE IS
// Kestrel owns its layout: the strips, headers, footers and pages that frame the components. They live
// here, one file per piece, and there is no index file: import from the piece's own file
// (`import { TableFrame } from '../layout/TableFrame'`), so area tickets add pieces without touching each
// other's files. A piece uses theme tokens and Tailwind utilities only, takes `children` (and a callback or
// a count where it needs one), and never takes `className`, `style` or any other styling prop. If a screen
// needs a piece to look different, change the piece or add another; do not pass styling in.
//
// Components (buttons, toggles, badges and the like) are shadcn on Base UI, in src/components/ (generated parts in
// src/components/ui/). They are built from chrome, so the check skips that directory.
//
// THE PIECES
// One file per piece, except where noted: a file that exports two pieces lists both.
//   Artwork.tsx           ArtworkHeader, FloatingBack and       <ArtworkHeader art={poster}>{name, facts}</ArtworkHeader>
//                         FloatingCorner: a phone's Title page,      <FloatingBack onClick={back} />
//                         artwork from edge to edge with Back and    <FloatingCorner>{menu}</FloatingCorner>
//                         a "…" menu over it
//   DrillLink.tsx         a figure or line that opens the      <DrillLink to="/library?q=is:wanted" label="Open Wanted in the Library"><span>9</span></DrillLink>
//                         screen behind it (Overview)
//   FilterButton.tsx      FilterButton,FacetFilterButton and    <FilterButton count={n}>{checkable items}</FilterButton>
//                         SortButton: the one Filter button      <FacetFilterButton query onQuery qualifiers />
//                         of a screen bar, and its Sort          <SortButton query onQuery qualifiers />
//   MiddlePath.tsx       MiddlePath and splitPath: a folder path   <MiddlePath path="/data/media/movies-family" />
//                         cut in the middle, keeping its last folder
//   NowCard.tsx           NowCard, NowBody, NowSub, NowList,      <NowCard title meta aside link>{<NowList><NowRow navIndex current lead right>{lines}</NowRow></NowList>}</NowCard>
//                         NowRow, NowLine, NowTitle, NowEmpty,
//                         NowSkeletonRows: the Overview's one card (every section of it) and its hairline rows
//   PageHeader.tsx        a screen's header inside the frame: the    <PageHeader title={name} parent={{ label: "Library", href: "library", onClick }} actions={...} />
//                         h1, or a breadcrumb back to its parent
//   PageSurface.tsx       centred card page (Login)              <PageSurface>{form}</PageSurface>
//   PosterRow.tsx         Titles as posters in one row that       <PosterRow title="Recently added" items={items} onOpenTitle={open} />
//                         scrolls sideways (a phone)
//   RowList.tsx           RowList, stackedRow, stackedRight: a    <RowList>{<Entity className={stackedRow} rightClassName={stackedRight} />}</RowList>
//                         list whose rows stack their right content when the list is narrow (container query)
//   SectionBlock.tsx      static section with a title and count  <SectionBlock title="Downloading" count={3}>{rows}</SectionBlock>
//   FootBar.tsx           FootBar: a phone screen's main    <FootBar><Button variant="primary">Adopt 3 Titles</Button></FootBar>
//                         action, held above the tab bar
//   SidePanel.tsx         SidePanel, FilterChips, SidePanelViews  <SidePanel title actions filter controls chips views footer />
//                         and SidePanelView: a screen's header,      chips={<FilterChips chips={filterChips(query, onQuery, qualifiers)} />}
//                         with its Views, filter, Filter, Sort       views={<SidePanelViews><NavItem trailing onClick>Errors</NavItem></SidePanelViews>}
//                         and chips over the content; `column` for
//                         Settings
//   StatCard.tsx          StatCard, StatStrip, StatTile: a       <StatCard title meta aside>{chart}</StatCard>  <StatStrip label><StatTile label>{figure}</StatTile></StatStrip>
//                         dashboard card in the NowCard, and the
//                         headline figures as one card of cells
//   TableFrame.tsx        the card around a data table, with a       <TableFrame footer={status}>{table}</TableFrame>
//                         status line at its foot
//   WidePage.tsx          wide, long page of cards (setup)       <WidePage>{cards}</WidePage>
//
// THE SCREEN HEADER (SidePanel; the full-width top bar is gone)
// A desktop screen is a column inside the shell's inset: a SidePanel first, the content under it. On a desktop the panel
// is a PageHeader (the title as h1, the footer's status, the actions) and, under it, one row with the Views, the filter
// and Filter and Sort, then the chips. With `column` (Settings, for its list of sections) it is a 280px column beside
// the content instead. Its rules:
//   - The title is the screen name, the h1 and the panel's accessible name. A screen has one panel, and no other heading
//     above its content. The desktop Library uses PageHeader itself, over its filter and its table in a TableFrame.
//   - `actions` are a "…" menu (a DotsMenu named "<Screen> actions") and at most one primary button: a svgOnly "+" named
//     for what it adds, such as "Add Title", or on a desktop the screen's one main action in words (Health's Run Checks
//     Again). Other text buttons live in the body or the content.
//   - `filter` is the screen's FilterBar, with its id kept (`/` focuses it) and its `?` help. `controls` is the
//     FilterButton (or FacetFilterButton) and the SortButton, in that order.
//   - `chips` are FilterChips built from the query by `filterChips`: one removable chip per active term value.
//   - `views` are named pages or presets of the screen, as NavItems with a trailing count; the current one has
//     aria-current. Not a Filter: a view is a place, a filter narrows it.
//   - The content under a panel is a PanelContent: 24px above and below and 32px at the sides (16 on a phone), a
//     section heading is `text-base` and a page title (Settings' page) `text-2xl`; `reading` keeps a text column to 880px,
//     left aligned. The Log's table is the one content that runs edge to edge.
//   - The footer is one line of status (keys, counts).
//   - On a phone the panel is the screen's top header: the name and the `actions` (the Shell supplies what runs
//     through SidePanelPhoneContext), then the field with `controls` as icon buttons. Views and
//     footer do not show: the screen renders its content after the panel.
//   - The panel takes content, not className or style, like every piece. Its keyboard behaviour stays with the screen
//     that owns the state: j/k, `/` and Escape are the screen's, the panel only holds the controls.
//   - The sidebar and the command menu (its Search or add item, ⌘K) are the Shell's and do not move into a panel.
//
// WHAT THE CHECK FORBIDS
// `bun run lint` runs `bun run --cwd web chrome` (web/scripts/chromeCheck.ts) over the SPA source. This
// comment is the rules' single source of truth: a new rule is documented here. Outside this module (and the
// marked files below) the check fails on the following. Each message names the file, line and the fix.
//
// 1. Chrome classes. In any string in a .ts or .tsx file, these class tokens, with any variant prefix
//    (`hover:`, `max-sm:`, `[&_.x]:`):
//      rounded-*  border-*  shadow-*  ring-*  bg-*  divide-*   (and the bare `rounded`, `border`, `shadow`, `ring`, `divide`)
//      !-important utilities (`!w-full`, `max-sm:!bottom-4`)
//      `*-subtle` (`bg-amber-subtle`): use the hue plus `contrast="low"`
//    Layout utilities (flex, gap, p-*, w-*, text-*, type utilities) are fine anywhere.
// 2. Hand-built elements. An intrinsic (lower-case) JSX element that a component replaces:
//      button -> Button, or Entity as="button"      a -> Link or ButtonLink
//      input -> Input, Checkbox, Radio, Toggle or Switch      select -> Select      textarea -> Textarea
//      label -> Label      table -> Table      hr -> Separator      dialog -> Modal or Sheet
//      progress -> Progress      kbd -> Kbd or KeyboardInput      code -> Code or Snippet
//      pre -> CodeBlock      svg -> Icon
//    `ul`, `ol`, `li`, `img`, `nav` and `header` are not flagged: docs/DESIGN.md says when a list is an
//    Entity.List.
// 3. Hand-built roles. A `role` attribute for a widget, on any JSX tag, intrinsic or a component
//    (giving a component a widget role is hand-building that widget):
//      dialog -> Modal      alertdialog -> DestructiveActionModal      switch -> Toggle
//      tab, tablist -> Tabs      menu, menuitem -> Menu      listbox, option -> Select or Combobox
//      progressbar -> Progress      tooltip -> Tooltip
//    `alert -> Error` is flagged on an intrinsic element only: `<Note role="alert">` and `<Error role="alert">` pass.
// 4. Hand-built overlays. `window.confirm`, `window.alert` and `window.prompt` -> Modal or
//    DestructiveActionModal; `createPortal` -> Toast, Popover or Sheet.
// 5. Tests. In `*.test.ts(x)` and src/test/, `toHaveClass(`, `.className`, `classList` and
//    `querySelector(All)('.` or `('[class`: tests assert what the user sees (role, name, text), not classes.
//    Rules 1-4 do not read tests.
//
// THE LINE EXEMPTION
// A comment on the line directly above exempts that one line from rules 1-3 (and from rule 5 in a test):
//
//   // chrome-ok: <reason>                 in code, or between the attributes of a JSX element
//   {/* chrome-ok: <reason> */}            in JSX children
//
// The reason says why no component fits, and must not be empty. An exemption whose next line has
// nothing to exempt fails as stale. Prefer a component; use the exemption for a domain visual (the
// episode grid) or a pattern with no component (a cursor list that is not a picker).
//
// THE MARKER
// A file that is wholly one thing may opt out of rules 1-3 with one comment line in the comment block at the
// top of the file, before any code (the very first line is the usual place):
//
//   // chrome: layout                    only for files in src/layout/; the file is a layout piece
//   // chrome: domain-visual             an allowlisted domain visual (poster frame, Agenda timeline, health
//                                        tile, episode grid); added on purpose, in review
//   // chrome: pending                   not adopted yet; the file must still have chrome, or the check fails
//                                        with "stale marker"
//
// An area ticket that adopts a file removes its `pending` marker in the same change. Adopting means the file
// then has no chrome, so the check passes unmarked; if some chrome remains for a good reason, replace
// `pending` with `domain-visual`, never leave it. Anything else after `chrome:` fails as unknown.
//
// Pieces are not used by screens until their area ticket adopts them, so knip lists `src/layout/*.tsx` as
// entry files (web/knip.json).
export {};
