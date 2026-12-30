# Product

For one household's media library. One app that finds, downloads and files movies and series, in place of Radarr and Sonarr.

## Principles

1. One app for both kinds. No second install for TV.
2. A household picks a Profile instead of tuning numbers: TRaSH Guides' scoring is built in.
3. A Title can keep several copies, such as 1080p and 4K, each filled and upgraded on its own.
4. Kestrel files and fills. Who may watch which copy is the media server's choice.
5. Moving in from Radarr and Sonarr must not mean downloading the library again.

Usenet only for now, with SABnzbd. Besides Titles, Kestrel fetches a YouTube link when asked, with yt-dlp; it follows no channel and uses no YouTube account.

## Words

Use these on screen, in the docs and in the code. `docs/guide/concepts.md` explains them.

- **Title**: a **Movie** or a **Series** that Kestrel tracks. Not "item", "media" or "show".
- **Version**: one copy of a Title, **HD** or **4K**. Not "Slot".
- **Profile**: the quality and language a Version aims for. Say "4K", not "UHD".
- **Release**: what an indexer offers. A **Grab** hands one to the download client; an **Import** files what came down.
- **Wanted**: a released Version with no file.
- **Channel**: a YouTube channel in the Library, its playlists as seasons. Not a Title. A show you name instead of a channel is filed the same way.
- **Root folder**: where a kind's Titles are filed. Not "Folder".
- **Request**: someone's ask for a Title.
- **Member**: a person of the household, learned from their media server profile. **Play**: one viewing by a Member, or their mark that they watched it.
