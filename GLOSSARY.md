# Kestrel

Kestrel finds, downloads and files movies and series for one household's media library, replacing Radarr and Sonarr with a single app.

## Language

### Library

**Title**:
A movie, a series or an album that Kestrel tracks. The shared concept behind all kinds wherever they behave alike.
_Avoid_: Media, item, show (for both kinds)

**Movie**:
A Title that is one film.
_Avoid_: Film

**Series**:
A Title made of seasons and episodes.
_Avoid_: Show, TV show

**Album**:
A Title that is one record as MusicBrainz groups it (a release group), whatever its **Pressings**. It belongs to one **Artist**, the first its credit names, or to Various Artists for a compilation. The Album is the smallest thing Kestrel monitors, wants, grabs or upgrades in music.
_Avoid_: Record, release (that is a Release), LP

**Artist**:
A performer or group whose **Albums** Kestrel tracks. Following an Artist adds its Albums, and every Album has its folder under its Artist's; the Artist is not a Title and has no Version of its own. An Album credited to several Artists belongs to the first and is only listed under the others.
_Avoid_: Band, performer

**Pressing**:
One concrete edition of an **Album** as MusicBrainz lists it (a release), with its date, country, format and track list. Any official Pressing can fill an Album; which one a Version holds is read from its files on Import or Adoption, never chosen beforehand.
_Avoid_: Edition (sounds like Version), release (that is a Release)

**Disc**:
One medium of a **Pressing**, such as a CD or a digital disc. A Disc is never followed, wanted or grabbed on its own.
_Avoid_: Medium, CD (for every kind)

**Track**:
One song on a **Pressing**, at its place on a **Disc**. A music Version holds one file per Track and is filled and upgraded as a whole **Album**; a Track has no monitoring of its own.
_Avoid_: Song, recording

**Placeholder Episode**:
An episode Kestrel added itself because a Release named it before TheTVDB listed it. It has a season and number but no name or air date until a metadata refresh adopts it.
_Avoid_: TBA episode, ghost episode

**Profile**:
A named, switchable quality-and-language target, such as HD, Any, 4K or 4K Remux. A Profile is a recipe: a resolution range, a Release Family and a language rule, and Kestrel backs it with the TRaSH profile that fits that recipe in the household's language. Any takes every resolution up to 1080p, for Titles that never had an HD release; it is always Bluray + WEB. A Profile requires the Primary Language, the Title's Original Language, or one named language (English, German or French). A Primary-Language Profile rejects, offers (an Original Offer) or accepts a Release that has the Title's Original Language but no Primary-Language audio. Profiles can be enabled or disabled and named as a Slot's default for new Movies or new Series. Any Profile can fill any Slot, and a Version's Profile can be switched at any time without moving or renaming the Version. On top of TRaSH's data a household sets, per Profile, the order and acceptance of the qualities, a Cutoff, an Upgrade-until Score, a minimum Score and Size limits, and can make a custom Profile as a copy of another. TRaSH's Custom Formats and their Scores stay TRaSH's.
_Avoid_: Quality profile, preset, UHD (say 4K), Kids Profile, TRaSH profile (for the Profile itself)

**Release Family**:
Which kind of Releases a Profile goes after, as TRaSH groups them: Bluray + WEB (encodes from either), Remux + WEB, WEB, or SQP. Every Profile has one; HD, Any and 4K are Bluray + WEB.
_Avoid_: Source (that is an Indexer), tier (TRaSH uses it for release groups), quality (as a noun for this)

**Cutoff**:
How far a Profile takes Upgrades: the quality that is "good enough" (a quality in the Profile's ladder, best first) and the Upgrade-until Score. A file has reached it when its quality is the Cutoff quality or a better one in the ladder, and its Score is at least the Upgrade-until Score; a Profile may set either or both, and with neither it never stops upgrading. A file at its Cutoff is left alone: no Release upgrades it and the Upgrade sweep does not search for it. A file below its Profile's Cutoff is not Wanted; it only waits for an Upgrade.
_Avoid_: Upgrade until (for the quality), cutoff unmet (for Wanted)

**Size limit**:
The smallest and largest size a Profile accepts, per Movie or per episode of a Series (a pack or multi-episode Release is judged per episode). A Release outside it is rejected as `size`, "over" or "under" the limit; "Grab anyway" overrides it, and the file imports as usual.

**Slot**:
A named place in every Title that holds at most one Version, such as Standard or 4K. A library has at most four Slots, so a Title has at most four Versions, and Settings and the API refuse a fifth. The admin adds, renames, orders and removes Slots; a Slot's label names its files, and each Slot has a default Profile per kind and says whether new Titles get it. No Slot is special: a Title needs at least one Version in some Slot. Which Version a viewer plays is the media server's choice, not Kestrel's.
_Avoid_: Tier (TRaSH uses it for release groups), Profile (for the place a Version fills)

**Primary Language**:
The household's own language, chosen once for the whole library: English, German or French. A Primary-Language Profile follows it when it changes; a Profile that requires a named language does not.
_Avoid_: Household language, dub language, German (when the Primary Language is meant)

**Original Language**:
The language a Title was made in, as its metadata states. A Profile can require it instead of the Primary Language or a named language.
_Avoid_: O-Ton, VO, English (when the Original Language is meant)

**Version**:
A Title's wanted copy in one Slot, under its own Profile, kept as its own file. Each Version is filled and upgraded on its own: a Release only ever replaces the file of the Version whose Profile it matches, never another Version's. All Versions of a Title live side by side in its folder. A Series Version holds one file per episode and is filled episode by episode.
_Avoid_: Edition, copy, quality (as a noun for the Slot)

**Dual-Language Release**:
A release carrying Primary Language audio plus the Title's Original Language audio in one file, labelled "DL" in German scene names and "MULTi" in French ones. For an English-original Title in a German household that means German and English. Language is a preference within a Version, not a separate Version.
_Avoid_: Multi-audio, DL or MULTi (unexpanded)

**Upgrade**:
Replacing a Version's file with a better-scoring Release. A monitored Version keeps upgrading until its file reaches its Profile's Cutoff; a Profile with no Cutoff never stops. An unmonitored Title, or an unmonitored episode of a Series, is not Upgraded.

**Not out yet**:
The state of a monitored Version, or episode of a Series Version, that has no file and is not released yet (see Wanted for when something counts as released). The Library's Status filter, rows, Slot Pills, Title page and Requests all say "Not out yet" (the filter value is `not_out_yet`; `unreleased` is the old value and still works). An unmonitored Version reads Not monitored even when it is also not out yet. Upcoming's "Wanted when out" names what Kestrel will do, not the state.
_Avoid_: Unreleased, Not released yet (in anything a person reads)

**Wanted**:
A monitored, released Version, or episode of a Series Version, that has no file or whose file no longer fits its Profile. An episode counts as released once it has aired (at its air time in its network's time zone, else from the start of its air date), once it is a Placeholder Episode, or, without an air date, once a later episode of its Series is out. A Movie with no release date anywhere counts as released once a Release for it has been seen. Unmonitored and unreleased ones are not Wanted, and a filled Version waiting for an Upgrade is not Wanted either.
_Avoid_: Missing (for the whole set), cutoff unmet

**Long Missing**:
Wanted for more than 90 days, counted from its release (an episode's air time), not from when the Title was added. A Title added more than 90 days after its release is Long Missing at once. A Series Version is Long Missing once any of its episodes is. A Long Missing Version is searched every 30 days.
_Avoid_: Stale, abandoned

**Rating**:
How well a ratings source's users like a Title: today TMDB's average vote out of 10, with how many votes it averages. Kestrel shows it and never acts on it. It is not a content rating, which Kestrel calls the Certification (an age rating such as PG or FSK 12), and not a Score.
_Avoid_: Score, audience score, vote (for the average)

**Adoption**:
Scanning files already on disk and matching them to Titles and Versions, so Kestrel manages them without downloading again.
_Avoid_: Import (reserved for completed downloads)

**Ticked / Selected (in Adoption)**:
A row of the plan is ticked when it is included in the commit; ticking is the plan's own choice and what a commit adopts. A row is selected when the admin has picked it, with the others, for a bulk action (tick, untick, accept suggested matches, set monitoring), which acts on the selection and never changes what is selected. Selecting "all in this filter" names the filter, not the rows loaded.
_Avoid_: Checked, picked (for either)

**Suggested match / Confident**:
For a Needs choice row, the candidate Kestrel ranks first by how its title, year and runtime fit the entry: the Suggested match. It is Confident when the year is within one of the name's, the title is a near-exact match (or close, with a runtime that fits every file) and no other candidate scores close; accepting suggested matches in bulk settles only the Confident ones, the way choosing them by hand does.
_Avoid_: Best match, auto-match, guess

**Outcome (of an Adoption row)**:
What became of a row after a commit: adopted, failed, skipped, not chosen (a Needs choice row nobody settled) or left out (a Matched row left unticked). The rows are kept with their outcomes, with the commit's result, until the next scan; Try again and Reopen put failed and not chosen rows back under review without one. A bulk edit's per-row answer (changed, left or failed) is its result, not an outcome.
_Avoid_: Status (a row's status is Matched, Needs choice or Skipped, before a commit), result (the whole commit's counts)

**Unmanaged file**:
A file under a root folder that no Version holds. Adoption can take it in, and Clean up can delete it.
_Avoid_: Untracked, orphaned, stray (file)

### Downloading

**Indexer**:
A service Kestrel searches for Releases and fetches their NZBs from. Every RSS read and every manual search asks each enabled Indexer; an automatic search asks them by Indexer Priority.
_Avoid_: Provider, tracker, source

**Indexer Priority**:
An Indexer's rank, lowest number first; Indexers with the same number form one group and are asked together. An automatic search asks the groups in turn and asks the next group only for what the earlier ones left: Wanted episodes or Upgrades no Release would be grabbed for, and Versions that found only an Original Offer. Among Releases of equal Score, the one from the higher-priority Indexer wins. When the NZB of a chosen Release cannot be fetched, the same Release is fetched from the next Indexer that offered it.
_Avoid_: Order, weight, tier (TRaSH uses it for release groups)

**Release**:
One downloadable post found on an Indexer, identified by its release name. The same post found on several Indexers is the same Release.
_Avoid_: NZB, result, torrent

**Custom Format**:
A named trait a Release can have, such as a release group tier, a Dual-Language Release or an unwanted encode, defined by TRaSH and worth a number of points under each Profile.
_Avoid_: CF (unexpanded), tag, rule

**TRaSH update**:
Kestrel moving to a newer set of TRaSH's Custom Formats, Scores and qualities, from the daily check, "Update from TRaSH" or a new Kestrel version that bundles a newer set. Every file is re-scored under the new set before it is used; a set that cannot be used is rejected whole and the previous one stays. The Log records each TRaSH update and each rejection, with what changed.
_Avoid_: Sync, snapshot (in what a person reads), refresh

**Score**:
The sum of the points of every Custom Format a Release matches under one Profile. The higher Score wins a Grab or an Upgrade.
_Avoid_: Rating (that is a Title's), rank

**Grab**:
Choosing a Release for a Version and handing it to the download client. Every download Kestrel tracks traces back to one Grab. One Grab may fill several Versions of a Title (a Movie or a Series) when the same Release is the pick for each: it is downloaded once and hardlinked under each Version.
_Avoid_: Snatch, download (as a noun)

**Original Offer**:
A Release with the Title's Original Language but no Primary-Language audio that a Version's Profile holds back for the admin instead of grabbing it: Accept grabs it, Dismiss keeps waiting for a Primary-Language Release. Once accepted, its file fills the Version until any acceptable Release replaces it, whatever the Scores.
_Avoid_: Original fallback, O-Ton offer, pending original

**Blocklist**:
Releases that failed and are never grabbed again.
_Avoid_: Blacklist

**Import**:
Moving a completed download into the library under its Title's folder and naming scheme.

**Stalled Import**:
An Import that cannot proceed until something outside Kestrel is fixed, such as a full disk or a missing folder. Activity's Stalled stage holds them.
_Avoid_: Stuck import, failed import

**Stuck download**:
A Grab whose download makes no progress: the download client has it paused, or its downloaded amount hasn't grown for an hour. Requesters see it as "Taking longer than usual".
_Avoid_: Stalled download, slow download

**Activity**:
The screen showing every Grab from search to Import, grouped by stage (Searching, Queued, Downloading, Post-processing, Importing, Stalled, Done, Failed), and the background work Kestrel is doing right now. Done and Failed reach back 7 days; older Grabs are left to the Log.
_Avoid_: Downloads, Queue (for the screen)

**Background job**:
One of Kestrel's fixed set of periodic loops (ADR 0007), such as the Search sweep, RSS, Import or the health checks: an idempotent pass over what the domain rows say is due, run on its own schedule or kicked awake. It is not a queued unit of work: there is no job table to resume from, and what runs now and the next run are kept in memory; only how each loop's last ten runs went is stored, so Health's run bars survive a restart. Health lists them under Background jobs.
_Avoid_: Task, scheduled job, queue entry

### Requests

**Request**:
An ask from someone other than the admin, such as a Silo user or a Requester, for a Title in one or more Slots, each optionally under a named Profile. It adds the Title or its missing Versions, never changes existing ones, and carries the Member who asked. The admin adding a Title or Version is not a Request.
_Avoid_: Add (for Requests), order

**Member**:
A person in the household as Kestrel knows them: the one who watches and, when they ask for a Title, the one a Request names. Kestrel learns Members from the Identities it sees and never creates one by hand; the admin names, merges, splits and marks them gone, and a gone Member keeps their past plays but is no longer waited on. The admin's own Plex account is a Member, and so is a shared account such as a living-room device.
_Avoid_: User, Viewer, Person, Account (for the person)

**Identity**:
One account a media server knows a Member by: a Plex account, or a Silo user's profile. Each new Identity starts as a Member of its own, and only the admin puts two Identities under one Member. A Silo Request names a Silo user, not a profile, so it counts as asked by every Member holding one of that user's profiles.
_Avoid_: Account, login

**Play**:
One viewing of a Movie or an Episode that a media server reports for an Identity. A Play counts as watched past the server's own completion point and as started otherwise; a viewing under two minutes is not a Play. Plays are never forgotten, and Kestrel keeps them even for a Title it no longer holds. With no Play, an item is unwatched only as far back as the household's history reaches; before the oldest Play Kestrel holds, it is unknown.
_Avoid_: View, scrobble, watch event

**Requester**:
A Member who signs in to Kestrel with their Plex account, allowed while that account has access to the household's Plex server, to search Titles, make Requests and follow their own. A Requester reaches nothing else; the admin is not a Requester.
_Avoid_: User, guest, Plex user (for the login)

**Watchlist**:
A person's Plex Watchlist: the titles they marked to watch some day, kept at plex.tv. Kestrel reads the owner's and those of friends who may request and who let friends see it (ADR 0019).
_Avoid_: Wishlist, watch list

**Watchlist Request**:
A Request Kestrel makes itself for a title newly added to a Watchlist, on behalf of that person, with the source `plex_watchlist`. Titles already on a Watchlist when Kestrel takes its baseline are not requested; the baseline is the first read that finds a title on it.
_Avoid_: Auto-request, watchlist sync (that is the Background job)

**Watch-ahead**:
Requesting a Series one season at a time: a Series Request that names no seasons (a Requester's, or one from Silo) starts with season 1, and Kestrel adds the next season to it once anyone on the Plex server or on Silo has watched 2 episodes of the newest season it holds (ADR 0019, ADR 0020).
_Avoid_: Auto-season, progressive download

**Upcoming**:
The timeline around today of episodes and movie releases, from the last two weeks to the next two months, with where each stands (not out yet, Wanted, downloading, Imported) and, after it, the Titles with no date yet. It stands in for a calendar.
_Avoid_: Calendar

### Deployment

**Backup**:
A copy of the database in `backups/`. Kestrel takes one before each schema migration (the newest five are kept) and one a day on its own, from the Backup job (the newest seven are kept, counted apart). Health shows the database's size and the age of the last one. Restoring is copying one over `kestrel.db` with Kestrel stopped; a Backup holds the database only, never your media.
_Avoid_: Snapshot (that is TRaSH's word for its data), export

**Config File**:
The file a deployment uses to declare the account, settings, Profiles and plugin instances it wants. Whatever it declares can't be changed in the UI; anything it leaves out stays the UI's to manage, down to a declared plugin instance's `enabled` when the file doesn't set it. Say "declared" for what it holds: a declared section, a declared instance.
_Avoid_: Managed, provisioned, locked (for what the Config File declares)
