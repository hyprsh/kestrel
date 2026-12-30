# Moving from Radarr and Sonarr

Kestrel replaces Radarr and Sonarr with one app. You don't have to start over: Kestrel can take in the library you already have, and you can run both until you trust it.

Read [Getting started](getting-started.md) first and set Kestrel up with a download client and an indexer. This page covers what is different.

## Coming from an older Kestrel

This Kestrel can't carry over the database of the earlier one, written in Go, and refuses to start on it. You set it up again and take your files back in with [Adoption](#point-kestrel-at-your-library). Accounts, API keys, settings, history, the Blocklist and Titles without a file are not carried over.

1. **While the old Kestrel still runs**, write down the Titles you have no file for and which Titles use a Profile other than the default. Finish or close open Silo requests and issues. Switch off **Grab automatically** and let downloads and Imports finish.
2. Back up `/config` and your library. Stop Kestrel and move `kestrel.db`, `kestrel.db-wal` and `kestrel.db-shm` out of `/config`.
3. Start the new Kestrel and walk through the setup screen, but skip **Adopt existing library**. Then switch off **Grab automatically** (Settings > Downloads > Automatic Grabs).
4. [Adopt your library](#point-kestrel-at-your-library), and add back the Titles you wrote down.
5. Before you switch **Grab automatically** on, check what is Wanted; the plan marks files their Profile does not accept. A Series monitored for all episodes searches for every aired episode you don't have. A file whose audio its Profile refuses counts as missing, and the next fitting Release replaces it, so switch that Version to the right Profile first.

If you use Silo, update the Kestrel plugin too and give its connection the new API key. Silo requests and issues from before the move are no longer connected to anything in Kestrel.

## How Kestrel compares

| In Radarr and Sonarr                                                    | In Kestrel                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two apps: Radarr for Movies, Sonarr for Series                          | One app. A Movie and a Series are two kinds of **Title**.                                                                                                                                                                                                                                                                                                                                                      |
| A second Radarr or Sonarr for 4K                                        | One app: a Title can have an HD [Version](concepts.md#version), a 4K one or both, side by side. A Series can be 4K for some episodes only.                                                                                                                                                                                                                                                                     |
| Quality profiles                                                        | [Profiles](concepts.md#profile). A recipe each: a resolution, a Release Family (Bluray + WEB, Remux + WEB, WEB or SQP) and a language. You add the ones you want, switch them on and off and choose defaults.                                                                                                                                                                                                  |
| Custom Formats and their scores, imported with a tool such as Recyclarr | Built in. Kestrel ships [TRaSH Guides](https://trash-guides.info)' Custom Formats and Scores for each Profile, and updates them daily. You don't import or edit them.                                                                                                                                                                                                                                          |
| A language set in a profile or a Custom Format                          | A [Primary Language](concepts.md#profile) for the whole library (English, German or French), and a Profile choice: Primary Language or the Title's Original Language.                                                                                                                                                                                                                                          |
| Quality cutoff and "Cutoff Unmet"                                       | A **Cutoff** per Profile (**Good enough at** and **Upgrade until Score** in Settings > Profiles), which you may leave empty. A monitored Version [upgrades](concepts.md#upgrade) until its file reaches the Cutoff, and a Profile with none never stops. There is no Cutoff Unmet list: a file below the Cutoff just waits for an Upgrade, and everything without a good file is [Wanted](concepts.md#wanted). |
| Root folders                                                            | Root folders, one list for Movies and one for Series, with a default each. Choose one when you add a Title.                                                                                                                                                                                                                                                                                                    |
| Monitored                                                               | Monitored, per Title and, for a Series, per season and episode. The add panel offers presets.                                                                                                                                                                                                                                                                                                                  |
| Calendar                                                                | **Upcoming**: the last two weeks to the next two months, with where each item stands.                                                                                                                                                                                                                                                                                                                          |
| Queue, History                                                          | **Activity** for Grabs, **Health** for background jobs, and the **Log** for everything Kestrel did.                                                                                                                                                                                                                                                                                                            |
| Download clients                                                        | SABnzbd only, for now.                                                                                                                                                                                                                                                                                                                                                                                         |
| Indexers synced from Prowlarr                                           | Newznab indexers added directly, each with an optional daily limit on API requests and on Grabs.                                                                                                                                                                                                                                                                                                               |
| Import lists, Overseerr or Jellyseerr                                   | **Requests** from Silo ([Silo requests](configuration.md#silo-requests)). There are no import lists and no sign-in for the people you share with.                                                                                                                                                                                                                                                              |
| Connect: refresh Jellyfin or Plex                                       | Kestrel refreshes Jellyfin and Plex after an Import (Settings > Media servers).                                                                                                                                                                                                                                                                                                                                |
| Naming format                                                           | One fixed naming scheme, so that Plex and Jellyfin group a Title's Versions as one item.                                                                                                                                                                                                                                                                                                                       |

## What has no equivalent

Kestrel makes fewer things configurable. If you rely on one of these, check before you switch:

- **Torrents and other download clients.** Kestrel is usenet only, with SABnzbd.
- **Editing Custom Formats and Scores.** There is no editor. A score that bothers you is TRaSH's to change, or a reason to pick another Profile. A Profile does let you set a minimum Score.
- **Free-form quality profiles.** A Profile is a recipe TRaSH backs: one resolution range (HD is 720p to 1080p, 4K, or an HD one that also takes SD, such as Any), a Release Family and a language. Within it you can reorder and switch off qualities, set a Cutoff, and limit the size per Movie and per episode, but you can't build a profile from nothing.
- **A naming editor.** The scheme is fixed.
- **Tags, delay profiles, release restrictions and notifications.** None of these exist. The Blocklist keeps out Releases that failed, and switching off **Grab automatically** stops all downloads for a while (Settings > Downloads > Automatic Grabs).
- **A Prowlarr connection.** Add each indexer by hand.
- **More than two copies.** A Title has at most one HD and one 4K [Version](concepts.md#version).

## Point Kestrel at your library

**Adoption** scans files that are already on disk, matches them to Titles and their HD or 4K Versions, and lets Kestrel manage them without downloading again.

Adoption renames files into Kestrel's scheme and moves them into the Title's folder, such as `Paddington (2014) {tmdb-116149}/`. Radarr and Sonarr will then see their files as missing. So back up your library and both apps' databases first, and don't let Radarr or Sonarr manage the same folders afterwards ([Running both](#running-both-side-by-side) shows how).

1. **Set the root folders.** In the setup screen or Settings > Library > Root folders, enter the folders your library already lives in, such as `/data/media/movies` and `/data/media/tv`. Keep them on the same mount as your downloads.
2. **Scan.** Choose **Adopt Existing Library** in the Library's **...** menu, or Settings > Library > Existing files (also the last step of the setup screen), then **Scan for Unmanaged Files**. Kestrel reads each folder and file, and plans:
   - **Matched:** Kestrel found the Title and its Version. These are ticked, and adopted when you commit.
   - **Needs choice:** Kestrel found candidates and ranks the best one as a suggested match. A match is _Confident_ when the year, the title and the runtime all fit and no other candidate comes close. Choose the right one by hand, or **Accept Suggested Matches** to settle only the Confident ones.
   - **Skipped:** Kestrel can't manage it, and says why: such as no readable video file, no enabled Profile for its resolution, or a Series Kestrel can't find on TheTVDB. For that last one, search for the Series on the row, pick it and paste its TheTVDB link or id. Every search on a row also takes a TMDB, TheTVDB or IMDb id or link.
3. **Review the plan.** Nothing changes until you commit. Untick what you don't want, and choose how adopted Titles are monitored. On a phone the plan is split into **Ready**, **Needs you** and **Skipped**; monitoring and **Discard Plan** are in the **...** menu at the top, and a row's files are behind its arrow.
4. **Adopt.** Choose **Adopt N Titles**. A Title either adopts completely or not at all: if one rename fails, the others for that Title are undone. The rows stay, with each outcome, until the next scan. **Try Again** puts failed ones back under review.
5. **Clean up.** Files under a root folder that no Version holds are called _unmanaged_. **Clean Up Unmanaged Files** in the Library's **...** menu lists them, and can delete the ones you don't want.

Later on, when a folder or file with videos in a root folder belongs to no Title or channel, a warning under Health names it and opens Adoption. Dismiss the warning to leave those where they are; it comes back when the list changes.

Kestrel matches best when a folder or file name carries an ID, such as `{tmdb-116149}`, `[tmdbid-116149]` or `[imdbid-tt1109624]`, which Radarr and Sonarr can add. It takes an ID as certain.

Whether a file is the HD or the 4K Version is read from the file itself, not its name. It gets the Profile your [Version defaults](getting-started.md#6-version-defaults-required) name for that resolution, or an Any Profile when the default wouldn't accept it, such as a 576p one. A file of a resolution that has no enabled Profile stays where it is. Of two files for one Version the higher Score wins, and the other stays where it is. A file that would replace one a Version already holds starts unticked. Check a few Titles afterwards. You can switch a Version's Profile at any time.

A Series with some episodes on disk only in HD keeps 4K to the episodes you have in 4K: Kestrel fetches no others, and no new ones, until you turn that on. A Series that is wholly in 4K stays so.

## How your quality profiles map

You can't import Radarr's or Sonarr's quality profiles or Custom Formats. Match your intent to one of Kestrel's Profiles:

| If your profile was...                                          | Use                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A 1080p profile, TRaSH's "HD Bluray + WEB" or similar           | **HD** as the HD Version default                                                                             |
| A "take anything up to 1080p" profile for old or obscure Titles | **Any**                                                                                                      |
| A 2160p profile, TRaSH's "UHD Bluray + WEB" or similar          | **4K** as the UHD Version default, or pick it for single Titles                                              |
| A Remux or WEB-only profile from TRaSH                          | The same Profile with another Release Family: add it from Suggested in Settings > Profiles                   |
| A profile that wants the original audio, such as for anime      | **HD Original** or **4K Original**                                                                           |
| A German or French dub preference through Custom Formats        | Set your Primary Language to German or French. **HD** then requires it, and a "DL" or "MULTi" Release counts |
| Your own Custom Formats or scores                               | No equivalent. Kestrel's Scores are TRaSH's                                                                  |

If you used TRaSH Guides' profiles and Custom Formats already, Kestrel's scoring will feel familiar: its Profiles are backed by the same ones.

## Running both side by side

Until you trust Kestrel, you can run it next to Radarr and Sonarr. Keep it from fighting them:

- **Use different folders.** Give Kestrel its own root folders, such as `/data/media/movies-kestrel`, and add Titles there. Don't adopt the folders Radarr and Sonarr still manage. Adoption renames files, which Radarr and Sonarr would see as missing.
- **Use separate download categories.** Create `movies-kestrel` and `tv-kestrel` in SABnzbd, and enter them in Kestrel's download client, so each app only sees its own downloads.
- **Don't let two apps grab the same Title.** Add a Title to Kestrel only after you unmonitor it in Radarr or Sonarr.
- **Watch your indexer's limits.** Both apps spend the same daily API requests and grabs. Set **API requests per day** and **Grabs per day** on Kestrel's indexer to leave room.
- **Mind your media server.** Two copies of one Title in two libraries show up twice. Keep Kestrel's folders in their own library until you switch.

## Switching over

When you are ready:

1. Back up everything.
2. In Radarr and Sonarr, unmonitor all Titles, or stop the containers. Keep them for a while as a record. Their databases are your history.
3. Point Kestrel's root folders at your real library and adopt it, as above.
4. Connect Plex or Jellyfin in Settings > Media servers, so Kestrel refreshes them from now on.
5. If you use Silo, install [Kestrel's plugin](configuration.md#silo-requests) so Requests go to Kestrel.
6. Watch Needs attention and the Log for a week. [Troubleshooting](troubleshooting.md) covers the usual problems.
