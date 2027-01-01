# Concepts in plain words

Kestrel uses a handful of words with a fixed meaning, and the app, the guides and the API all use them the same way. This page explains each with an example.

Here is the whole flow in one picture. You add a **Title**. Kestrel makes an HD **Version** of it, a 4K one or both, each under a **Profile**. A Version with no file is **Wanted**. Kestrel searches your indexers, scores the **Releases** it finds, picks one in a **Grab** and hands it to your download client. When the download finishes, Kestrel runs an **Import**: the file moves into your library.

## Title

A movie or a series that Kestrel tracks. It comes in two kinds: a **Movie** is one film, and a **Series** is seasons and episodes.

Example: _Paddington_ (2014) is a Movie, and _Breaking Bad_ is a Series. Kestrel looks up Movies at TMDB and Series at TheTVDB, so a Title's posters, seasons and air dates come from there.

## Channel

A YouTube channel you asked something from, or a show you named for videos of any channel. It is not a Title: it has no Versions or Profiles, and nothing is searched for it. Its videos are filed like a series, with a season for each playlist. **Follow** a channel or playlist, and its new videos come by themselves. See [YouTube](configuration.md#youtube).

## Album

A record by an artist, with its tracks, as MusicBrainz lists it. It is not a Title: it has no Versions or Profiles. Albums are there only while a Root folder for music is set. See [Music](configuration.md#music).

## Version

One copy of a Title, kept as its own file, in HD or in 4K. A Title has at most one of each, and at least one overall. Settings calls 4K **UHD**. Each Version is filled and upgraded on its own: a new Release only ever replaces the file of the Version it matches.

Example: you keep _Cyberpunk: Edgerunners_ in HD only, and _Dune_ in both, so the 4K projector gets the 4K file and the kitchen tablet the HD one. Both lie side by side in the Title's folder, and which one plays is the media server's choice. Kestrel finds a better 1080p Release and replaces only the HD file.

For a Series, a Version holds one file per episode and fills episode by episode.

- **A new Title** gets the Versions your [Version defaults](getting-started.md#6-version-defaults-required) name (Settings > Profiles), and you can change that while adding it.
- **Later** you can add the other Version from the Title's **...** menu, switch a Version to another Profile, or remove one.
- **4K by episode.** A Series' 4K Version can leave episodes out: tick episodes and choose **Get in 4K** or **Stop Getting in 4K**. The switch for new episodes says whether later ones are fetched in 4K too.
- **An unused one.** [Free up space](configuration.md#free-up-space) can delete one Version of a Movie or a season while the other stays. Kestrel does not fetch it again until someone asks for it.

## Profile

A named quality-and-language target that a Version follows, such as HD, Any or 4K Remux. A Profile is a recipe of three choices, and is for HD or for 4K. Kestrel backs each recipe with the matching [TRaSH Guides](https://trash-guides.info) profile.

- **Resolution:** HD (720p to 1080p), 4K, or Any (every resolution up to 1080p, for Titles that never had an HD Release).
- **Release Family:** which kind of Releases it goes after, as TRaSH groups them. **Bluray + WEB** takes encodes from either source, **Remux + WEB** takes untouched Blu-ray remuxes and WEB downloads, **WEB** takes WEB downloads only, and **SQP** is TRaSH's streaming-quality set. Any is always Bluray + WEB.
- **Language:** your Primary Language, the Title's Original Language, or one named language (English, German or French).

A fresh install has six built-in Profiles, and the setup asks which of them new Titles get. **Suggested** in Settings > Profiles adds more. A Profile that names a language, such as "HD German", always wants that language, whatever your Primary Language is.

| Profile      | Resolution | Release Family | Language                            |
| ------------ | ---------- | -------------- | ----------------------------------- |
| HD           | HD         | Bluray + WEB   | Needs your Primary Language         |
| HD Original  | HD         | Bluray + WEB   | Needs the Title's Original Language |
| Any          | Any        | Bluray + WEB   | Needs your Primary Language         |
| Any Original | Any        | Bluray + WEB   | Needs the Title's Original Language |
| 4K           | 4K         | Bluray + WEB   | Needs your Primary Language         |
| 4K Original  | 4K         | Bluray + WEB   | Needs the Title's Original Language |

Your **Primary Language** is the one language your library is for: English, German or French, set once in Settings. The **Original Language** is the language a Title was made in.

Example: a German household sets German. For a Japanese anime, the HD Profile wants German audio, and HD Original wants Japanese. If only a Japanese Release exists, the HD Profile can reject it, offer it to you in Needs attention, or accept it, as you choose in Settings > Profiles. A release with both languages in one file (marked "DL" in German release names and "MULTi" in French ones) counts as having your Primary Language.

Not every recipe exists, because Kestrel never falls back to another language or another Release Family. A recipe is only offered where TRaSH has a profile for it. English has all four Release Families. German has Bluray + WEB and Remux + WEB, and no WEB or SQP: a German household has no WEB recipe for its Primary Language, but it can add "WEB English", which asks for English audio and is backed by TRaSH's English WEB profile. French has Bluray + WEB, and Remux + WEB for Movies only. SQP has Movies only. A Profile that covers only Movies can't be a Version default for Series, and Kestrel refuses a Series Version under it.

You can switch a Version to another Profile of the same resolution at any time, such as from HD to Any for a film with no HD Release. Its file stays where it is.

**New Profile…** copies a Profile to start from, and **Edit** opens its sheet:

| Setting                                     | What it does                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Enabled**                                 | Whether you can use the Profile. One that is a Version default stays enabled.                                        |
| **Qualities, best first**                   | Reorder them, or switch one off so it is never grabbed.                                                              |
| **Good enough at**, **Upgrade until Score** | Where [Upgrades](#upgrade) stop.                                                                                     |
| **Minimum Score**                           | A Release below it is rejected.                                                                                      |
| **Size per episode**, **Size per Movie**    | The smallest and largest a Release may be, in GB. Empty for no limit.                                                |
| **Audio**                                   | What to do with a Release that has only the Original Language: reject it, offer it in Needs attention, or accept it. |

The sheet also lists the Custom Formats behind the Score.

## Custom Format and Score

A **Custom Format** is a named trait a Release can have, such as being from a trusted release group, carrying both languages, or being an unwanted encode. TRaSH Guides defines them. Each is worth a number of points under a Profile.

A Release's **Score** is the sum of the points of every Custom Format it matches under that Profile. The higher Score wins a Grab or an Upgrade.

Example: for the HD Profile, a 1080p Release from a top release group matches a Custom Format worth many points. An otherwise identical one from an unknown group matches none, scores lower, and loses. You don't edit Custom Formats or their Scores in Kestrel. They come from TRaSH, and Kestrel refreshes them daily (Settings > Profiles > TRaSH). What you can set per Profile is a minimum Score.

## Wanted

A Version, or an episode of a Series Version, that Kestrel should have and doesn't, or whose file no longer fits its Profile. It has to be monitored and released.

Example: _Paddington in Peru_ is in your Library, but its HD Version has no file yet. It is Wanted from its release date on, and Kestrel keeps searching for it until it finds a Release, closely at first and then less and less often (see below). An episode counts as released once it has aired, so next Tuesday's episode of a Series isn't Wanted until Tuesday, unless a file for it arrives earlier, for example from a streaming service that has it ahead of the broadcast. An unmonitored Title or episode is never Wanted. A file waiting for an Upgrade isn't Wanted either: it is already filled.

The Library filter `is:wanted` lists everything Wanted.

### How often Kestrel searches

Kestrel searches a Wanted Version again and again on a schedule that follows how recent the content is. Releases show up in the first hours and days after a Movie comes out or an episode airs, and rarely long after. The age counts from the Movie's release, or for a Series from the latest aired episode of the season (each season is scheduled on its own).

| Recency                                                         | Searches                                                                                                                                 |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Recent:** out within 30 days of when it became Wanted         | When it becomes Wanted, then 1, 3 and 7 days after, then weekly, then every 30 days once it is Long Missing (90 days after the release). |
| **Old:** out more than 30 days before it was added or monitored | When you add it, once more a day later, then every 30 days.                                                                              |
| **Upcoming:** not out yet                                       | Not searched. Once it is out it is Recent.                                                                                               |

An old Movie that you add today, or a Series that ended years ago, is therefore searched twice in its first day and then once a month, not daily and weekly. A new episode that airs in an old Series restarts the early schedule for its season, a day after it airs. A Movie with no release date anywhere is searched weekly until a Release for it is seen.

Other searches fit in like this:

- Any search that completes counts as the Version's search, whatever started it: **Search Now**, a bulk Search, a retry or the schedule. The next scheduled search is counted from it.
- A search that cannot finish (an indexer fails, a Grab cannot be sent) is tried again after 15 minutes, then 30 minutes, 1 hour and so on, but never later than the next scheduled search. A search that completes ends the backoff.
- When an Import is rejected, or you cancel a Grab and blocklist it, Kestrel looks for the next best Release at once, and only for the season or episodes that Grab was for. If the same Version is rejected or blocklisted again, the next such retry waits 15 minutes, then 30 minutes, 1 hour and so on up to 24 hours. A successful Import ends the waiting. The scheduled search makes the retry that had to wait. Where a season pack turns out to hold no file of an episode it was grabbed for, such as half a season posted as the whole, only a Release that names the episode is taken for it from then on; you can still grab a pack by hand.
- A failed download is followed by another search at once, too.
- A Version that already has a file is searched for an Upgrade every 30 days.
- **Search Now** always runs at once.

The Title page shows the **Last search** of a Wanted Version and when the next one comes, such as "next search in 4 h". "Search due now" means its time has come and the next pass takes it. No time is shown where no search will come, such as while a Grab is fetching all that is Wanted.

## Long Missing

A Version that has been Wanted for more than 90 days. A Series Version is Long Missing once any of its episodes is. Kestrel counts from the release, so an old Movie that you add today is Long Missing at once. The Library's filter `is:long_missing` lists them. A Long Missing Version is searched every 30 days.

Example: a rare 4K Release of an old film that no indexer has. Three months after the release, it is Long Missing and `is:long_missing` in the Library lists it, so you can decide to drop the 4K Version or look elsewhere.

## Grab

Choosing a Release for a Version and handing it to the download client. Every download Kestrel tracks traces back to one Grab. Activity shows each Grab from searching to Import, grouped by stage. YouTube downloads are not Grabs, but Activity shows them too.

Example: Kestrel searches for _Paddington 2_, scores 12 Releases, and picks the best one that fits. It sends that NZB to SABnzbd. That is a Grab. If the download fails because of the Release, it goes on the **Blocklist**, so Kestrel never grabs it again, and Kestrel looks for another at once. A failure of the download client itself blocklists nothing.

## Import

Moving a completed download into your library, under its Title's folder and naming scheme. Kestrel hardlinks the file when downloads and library share a mount, so it takes no extra space ([The `/data` layout](getting-started.md#the-data-layout)).

Example: SABnzbd finishes `Paddington.2.2017.1080p.BluRay-GRP`. Kestrel imports it to `/data/media/movies/Paddington 2 (2017) {tmdb-346648}/` and names it `Paddington 2 (2017) {tmdb-346648} - [Bluray-1080p]…`. Then it tells Plex or Jellyfin to refresh.

Adopting files that are already in your library is a different thing, called **Adoption**. See [Moving from Radarr and Sonarr](moving-from-radarr-and-sonarr.md).

## Upgrade

Replacing a Version's file with a better-scoring Release. A monitored Version keeps upgrading until its file reaches its Profile's **Cutoff**, and a Profile with no Cutoff never stops. You set a Cutoff in Settings > Profiles, on a Profile's sheet: **Good enough at** names a quality, and **Upgrade until Score** a Score. A file has reached the Cutoff when its quality is that one or a better one and its Score is at least the Upgrade-until Score. Whichever of the two you leave empty isn't checked. A file that has reached it is left alone. A file below the Cutoff isn't Wanted, it only waits for an Upgrade. An unmonitored Title, or an unmonitored episode of a Series, is not upgraded.

The Title page says **Upgrading to Cutoff** or **At Cutoff** for a Version that has everything it wants, and its chip in a Library row says **Upgrade wanted** while a file is below the Cutoff. Neither says anything of a Cutoff where it does not apply: a Profile with no Cutoff, or a Title that is not monitored.

Example: you import a 1080p WEB-DL of a new film. Weeks later a BluRay Release with a higher Score appears, and Kestrel grabs it and replaces the file.

## Views and the Filter menu

Two ways to narrow a list that look alike and do different things.

- **Views** are ready-made pages of a screen, listed over its rows (on a phone, the first section of the Filter menu): the Log's Errors, Warnings and Grabs, Activity's In progress and Failed, Upcoming's Wanted when out and Recently out. You are on one View at a time, and each shows how many rows it holds.
- **The Filter menu** refines the View you are on. Each section (Kind, Version and so on) lists values to tick. Ticking several values of one section shows rows that match any of them, and ticking in several sections shows rows that match all. Shift+click on a value excludes it (`-resolution:uhd`). What you pick shows in the filter field as text (`kind:errors`, `resolution:uhd`), and a bookmarked address (`?q=`) keeps it. A phone Library's segment (**Movies**, **Wanted**) is not repeated in the field. The button counts the sections in use, and **Clear All** at the top empties the filter.

Example: in the Log, choose the **Errors** View for failures only, then tick **Version > 4K** in the Filter menu to see the failures of 4K Versions. Choosing **Grabs** next starts over from that View, and keeps only the sort.

## Member and Play

A **Member** is a person of the household, learned from their Silo profile. A **Play** is one viewing of a movie or an episode by a Member, or their mark that they watched it. Kestrel [records them from Silo](configuration.md#watch-history-from-silo).

## Requests

An ask from someone other than the admin, such as a person who shares your Plex server or a Silo user, for a Title in HD, 4K or both, sent by Silo or by a script with the API key. A Request adds the Title or its missing Versions, and never changes existing ones. It carries who asked. Asking again for one you have since removed adds it again. You adding a Title yourself is not a Request. [Configuration](configuration.md#silo-requests) explains the Silo side.
