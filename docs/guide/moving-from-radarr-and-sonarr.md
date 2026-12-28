# Moving from Radarr and Sonarr

Kestrel replaces Radarr and Sonarr with one app. You don't have to start over: Kestrel can take in the library you already have, and you can run both until you trust it.

Read [Getting started](getting-started.md) first and set Kestrel up with a download client and an indexer. This page covers what is different.

## How Kestrel compares

| In Radarr and Sonarr                                                    | In Kestrel                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two apps: Radarr for Movies, Sonarr for Series                          | One app. A Movie and a Series are two kinds of **Title**.                                                                                                                                                                                                                                                                                                                                                              |
| A second Radarr or Sonarr for 4K                                        | [Slots](concepts.md#slot) in one app: up to four of your own, such as **Standard** and **4K** (the setup's Standard + 4K preset makes both). A Title can hold a file in each, side by side.                                                                                                                                                                                                                                    |
| Quality profiles                                                        | [Profiles](concepts.md#profile). A recipe each: a resolution, a Release Family (Bluray + WEB, Remux + WEB, WEB or SQP) and a language. You add the ones you want, switch them on and off and choose defaults.                                                                                                                                                                                                          |
| Custom Formats and their scores, imported with a tool such as Recyclarr | Built in. Kestrel ships [TRaSH Guides](https://trash-guides.info)' Custom Formats and Scores for each Profile, and updates them daily. You don't import or edit them.                                                                                                                                                                                                                                                  |
| A language set in a profile or a Custom Format                          | A [Primary Language](concepts.md#profile) for the whole library (English, German or French), and a Profile choice: Primary Language or the Title's Original Language.                                                                                                                                                                                                                                                  |
| Quality cutoff and "Cutoff Unmet"                                       | A **Cutoff** per Profile (**Good enough at** and **Upgrade until Score** in Settings > Slots & Profiles), which you may leave empty. A monitored Version [upgrades](concepts.md#upgrade) until its file reaches the Cutoff, and a Profile with none never stops. There is no Cutoff Unmet list: a file below the Cutoff just waits for an Upgrade, and everything without a good file is [Wanted](concepts.md#wanted). |
| Root folders                                                            | Root folders, one list for Movies and one for Series, with a default each. Choose one when you add a Title.                                                                                                                                                                                                                                                                                                            |
| Monitored                                                               | Monitored, per Title and, for a Series, per season and episode. The add panel offers presets.                                                                                                                                                                                                                                                                                                                          |
| Calendar                                                                | **Upcoming**: the last two weeks to the next two months, with where each item stands.                                                                                                                                                                                                                                                                                                                                  |
| Queue, History                                                          | **Activity** for Grabs, **Health** for background jobs, and the **Log** for everything Kestrel did.                                                                                                                                                                                                                                                                                                                    |
| Download clients                                                        | SABnzbd only, for now.                                                                                                                                                                                                                                                                                                                                                                                                 |
| Indexers synced from Prowlarr                                           | Newznab indexers added directly, each with an optional daily limit on API requests and on Grabs.                                                                                                                                                                                                                                                                                                                       |
| Import lists, Overseerr or Jellyseerr                                   | **Requests**: people who share your Plex server sign in to Kestrel with Plex, and Kestrel can read Plex Watchlists. Silo users can ask too. See [Requesters](configuration.md#requesters-plex-sign-in).                                                                                                                                                                                                                |
| Connect: refresh Jellyfin or Plex                                       | Kestrel refreshes Jellyfin and Plex after an Import (Settings > Media servers).                                                                                                                                                                                                                                                                                                                                        |
| Naming format                                                           | One fixed naming scheme, so that Plex and Jellyfin group a Title's Versions as one item.                                                                                                                                                                                                                                                                                                                               |

## What has no equivalent

Kestrel makes fewer things configurable. If you rely on one of these, check before you switch:

- **Torrents and other download clients.** Kestrel is usenet only, with SABnzbd.
- **Editing Custom Formats and Scores.** There is no editor. A score that bothers you is TRaSH's to change, or a reason to pick another Profile. A Profile does let you set a minimum Score.
- **Free-form quality profiles.** A Profile is a recipe TRaSH backs: one resolution range (HD is 720p to 1080p, 4K, or Any, which takes every resolution up to 1080p), a Release Family and a language. Within it you can reorder and switch off qualities, set a Cutoff, and limit the size per Movie and per episode, but you can't build a profile from nothing.
- **A naming editor.** The scheme is fixed.
- **Tags, delay profiles, release restrictions and notifications.** None of these exist. The Blocklist keeps out Releases that failed, and switching off **Grab automatically** stops all downloads for a while (Settings > Downloads > Automatic Grabs).
- **A Prowlarr connection.** Add each indexer by hand.
- **More than four Slots.** A Title has up to four copies, one per [Slot](concepts.md#slot).

## Point Kestrel at your library

**Adoption** scans files that are already on disk, matches them to Titles and Versions, and lets Kestrel manage them without downloading again.

Adoption renames files into Kestrel's scheme and moves them into the Title's folder, such as `Paddington (2014) {tmdb-116149}/`. Radarr and Sonarr will then see their files as missing. So back up your library and both apps' databases first, and don't let Radarr or Sonarr manage the same folders afterwards ([Running both](#running-both-side-by-side) shows how).

1. **Set the root folders.** In the setup screen or Settings > Library > Root folders, enter the folders your library already lives in, such as `/data/media/movies` and `/data/media/tv`. Keep them on the same mount as your downloads.
2. **Scan.** Choose **Adopt Existing Library** in the Library's **...** menu, or Settings > Library > Existing files (also the last step of the setup screen), then **Scan for Unmanaged Files**. Kestrel reads each folder and file, and plans:
   - **Matched:** Kestrel found the Title and its Version. These are ticked, and adopted when you commit.
   - **Needs choice:** Kestrel found candidates and ranks the best one as a suggested match. A match is _Confident_ when the year, the title and the runtime all fit and no other candidate comes close. Choose the right one by hand, or **Accept Suggested Matches** to settle only the Confident ones.
   - **Skipped:** Kestrel can't manage it, and says why: no readable video file, no enabled default Profile for its Slot, or a Series Kestrel can't find on TheTVDB.
3. **Review the plan.** Nothing changes until you commit. Untick what you don't want, and choose how adopted Titles are monitored.
4. **Adopt.** Choose **Adopt N Titles**. A Title either adopts completely or not at all: if one rename fails, the others for that Title are undone. The rows stay, with each outcome, until the next scan. **Try Again** puts failed ones back under review.
5. **Clean up.** Files under a root folder that no Version holds are called _unmanaged_. **Clean Up Unmanaged Files** in the Library's **...** menu lists them, and can delete the ones you don't want.

Kestrel matches best when a folder or file name carries an ID, such as `{tmdb-116149}`, `[tmdbid-116149]` or `[imdbid-tt1109624]`, which Radarr and Sonarr can add. It takes an ID as certain.

A file's Slot comes from a Slot label (or an old label of it) in its name, such as Kestrel's own `- [Standard]` or `- [4K]`. Without one, Kestrel picks the first Slot whose default Profile accepts the file's resolution, and the review lists the guess. Its Profile is the default of that Slot, or an enabled Any Profile when the default wouldn't accept the file, such as a 576p one. Check a few Titles afterwards. You can switch a Version's Profile at any time.

## How your quality profiles map

You can't import Radarr's or Sonarr's quality profiles or Custom Formats. Match your intent to one of Kestrel's Profiles:

| If your profile was...                                          | Use                                                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A 1080p profile, TRaSH's "HD Bluray + WEB" or similar           | **HD** as the Standard default                                                                               |
| A "take anything up to 1080p" profile for old or obscure Titles | **Any**                                                                                                      |
| A 2160p profile, TRaSH's "UHD Bluray + WEB" or similar          | **4K**, in a 4K Slot (the Standard + 4K preset makes one). Tick 4K when you add a Title                      |
| A Remux or WEB-only profile from TRaSH                          | The same Profile with another Release Family: add it from Suggested in Settings > Slots & Profiles           |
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
5. Move your requests over: switch on [Requesters](configuration.md#requesters-plex-sign-in) so the people you share with can ask Kestrel instead of Overseerr or Jellyseerr.
6. Watch Needs attention and the Log for a week. [Troubleshooting](troubleshooting.md) covers the usual problems.
