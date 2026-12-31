# Getting started

This guide takes you from nothing to your first download, in about fifteen minutes. Kestrel is usenet only, and SABnzbd is the one download client it supports today.

**Before you start, you need:**

- Docker with Compose.
- A usenet provider, the service that carries the downloads.
- An account at a Newznab indexer, the site that lists what's on usenet.

**You will:**

1. [Create your folders](#the-data-layout).
2. [Start Kestrel and SABnzbd](#start-kestrel-and-sabnzbd).
3. [Set up SABnzbd](#set-up-sabnzbd).
4. [Walk through Kestrel's setup screen](#walk-through-kestrels-setup).
5. [Add a Title](#add-your-first-title) and watch it arrive.

New words such as Title, Version and Profile are explained as they come up, and [Concepts](concepts.md) has them all in plain words.

## The /data layout

Kestrel moves a finished download into your library with a **hardlink**: a second name for the same file, so the Import takes no extra space and happens at once. Hardlinks only work inside one filesystem. So downloads and library must be under one mount, and both Kestrel and SABnzbd must see it at the same path. The layout from [TRaSH Guides](https://trash-guides.info/File-and-Folder-Structure/) does this:

```text
/data                      the one folder you mount into every container
├── usenet
│   ├── incomplete         SABnzbd's temporary folder
│   └── complete
│       ├── movies         SABnzbd's "movies" category
│       └── tv             SABnzbd's "tv" category
└── media
    ├── movies             Kestrel's Movies root folder
    └── tv                 Kestrel's Series root folder
```

On the host, `/data` is a folder such as `/srv/data` on one disk or pool. Create the folders once, and give them to the user you'll run the containers as (`1000`, unless you change `PUID` and `PGID`). Kestrel never changes who owns `/data`, so skip this and it can't write there.

```sh
sudo mkdir -p /srv/data/usenet/incomplete /srv/data/usenet/complete/movies /srv/data/usenet/complete/tv /srv/data/media/movies /srv/data/media/tv
sudo chown -R 1000:1000 /srv/data
```

If the two sit on different mounts, Imports still work, but each one copies the file. [Troubleshooting](troubleshooting.md#imports-are-copied-not-hardlinked) shows how to spot and fix it.

## Start Kestrel and SABnzbd

Save this as `compose.yaml`. Change `TZ` to yours, and `/srv/data` if your folder is elsewhere.

```yaml compose.yaml
services:
  kestrel:
    image: ghcr.io/hyprsh/kestrel:latest
    container_name: kestrel
    environment:
      - PUID=1000
      - PGID=1000
      - UMASK=002
      - TZ=Europe/Berlin
    volumes:
      - ./kestrel:/config # SQLite database, migration backups, poster cache
      - /srv/data:/data # media library and downloads
    ports:
      - 7676:7676
    restart: unless-stopped

  sabnzbd:
    image: lscr.io/linuxserver/sabnzbd:latest
    container_name: sabnzbd
    hostname: sabnzbd # lets Kestrel reach SABnzbd by this name on its first start
    environment:
      - PUID=1000
      - PGID=1000
      - UMASK=002
      - TZ=Europe/Berlin
    volumes:
      - ./sabnzbd:/config
      - /srv/data:/data
    ports:
      - 8080:8080
    restart: unless-stopped
```

Then start both:

```sh
docker compose up -d
```

Kestrel is at <http://localhost:7676> and SABnzbd at <http://localhost:8080>. If they run on another machine, use its address instead of `localhost`.

## Set up SABnzbd

Open SABnzbd and its wizard asks for your usenet provider's server details. Enter them. Then, in SABnzbd's Config:

1. **Folders:** set the Temporary Download Folder to `/data/usenet/incomplete` and the Completed Download Folder to `/data/usenet/complete`.
2. **Categories:** add `movies` and `tv`, and set each one's Folder/Path to its own name, so downloads land in `/data/usenet/complete/movies` and `/data/usenet/complete/tv`.
3. **General:** copy the **API Key**. Kestrel needs it in a minute.

Kestrel tells SABnzbd which category to use, and reads back where each download finished. That is why both must see `/data` at the same path.

## Walk through Kestrel's setup

Open <http://localhost:7676>. A fresh Kestrel shows the setup screen, a short list of steps. Each step is tagged **Required** or **Optional**, so you can see what you may skip. A step folds to a one-line summary once it is done, and **Edit** opens it again. You can change every answer later in Settings, and Settings > General > Setup walks you through these steps again.

Short on time? These answers work for most people:

| Step               | If you're not sure                                                   |
| ------------------ | -------------------------------------------------------------------- |
| Primary Language   | The language you watch in.                                           |
| Download client    | `http://sabnzbd:8080`, its API key, and the categories as prefilled. |
| Indexer            | Your indexer's URL and API key. Leave the rest.                      |
| Root folders       | Leave them, if you used the layout above.                            |
| Version defaults   | **HD** for Movies and Series in HD, **None** for UHD.                |
| Profiles and Adopt | Skip them.                                                           |
| Summary            | **Finish Setup**.                                                    |

### 1. Account (required)

Choose a username and a password of at least eight characters, and type the password a second time to confirm it. Kestrel is never open without a login. This is the admin account.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/01-setup-account-dark.png">
  <img alt="The Account section of the setup screen, with username, password and confirm password fields" src="images/01-setup-account-light.png">
</picture>

### 2. Primary Language (required)

Choose the language your household watches in: English, German or French. Kestrel looks for Releases with that audio, falling back to a Title's original language when you allow it. The release-date country decides when a Title counts as released. It follows the language until you edit it.

You can change both later in Settings. Changing the language re-scores the files you already have.

### 3. Download client (required)

Connect SABnzbd:

| Field               | What to enter                                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **URL**             | `http://sabnzbd:8080`. In one compose file, a container reaches another by its service name. If SABnzbd runs elsewhere, use its address. |
| **API key**         | The key you copied from SABnzbd's Config > General.                                                                                      |
| **Movie category**  | `movies`, as you named it in SABnzbd.                                                                                                    |
| **Series category** | `tv`, as you named it in SABnzbd.                                                                                                        |

Choose **Test Connection**, then **Save**. If it says SABnzbd refused the hostname, see [SABnzbd refused the hostname](troubleshooting.md#sabnzbd-refused-the-hostname).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/02-setup-download-client-dark.png">
  <img alt="The Download client section filled in for SABnzbd" src="images/02-setup-download-client-light.png">
</picture>

### 4. Indexer (required)

An indexer is the site that lists what's on usenet. Kestrel searches it and fetches the NZB files. It speaks Newznab, which almost every usenet indexer does.

| Field                                          | What to enter                                                                                                              |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **URL**                                        | Your indexer's address, such as `https://indexer.example`. Your indexer's API or "Newznab" help page shows it.             |
| **API key**                                    | From your indexer account's profile or API page.                                                                           |
| **Movie categories** and **Series categories** | Leave `2000` and `5000`, the Newznab standard for movies and TV.                                                           |
| **Seconds between searches**                   | The least Kestrel waits between two searches of this indexer. Leave `2`; raise it if your indexer is strict. `0` for none. |
| **API requests per day**                       | Your indexer's daily limit, or a little under it. The automatic search stops at 80 % of it. Leave it empty for no limit.   |
| **Grabs per day**                              | The same for downloads, if your indexer limits them.                                                                       |

Choose **Test Connection**, then **Save**. You can add more indexers later in Settings > Downloads.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/03-setup-indexer-dark.png">
  <img alt="The Indexer section filled in for a Newznab indexer" src="images/03-setup-indexer-light.png">
</picture>

### 5. Root folders (required)

The root folders are where Kestrel puts your Movies and your Series. They are prefilled for the layout above: `/data/media/movies` and `/data/media/tv`. Each folder must exist and be writable by Kestrel. Keep them on the same mount as your downloads, or Imports can't hardlink. Add a second folder if you want one for another audience, such as `/data/media/movies-kids`. The first is the default.

### 6. Version defaults (required)

A Title can be kept in HD, in 4K or both, and each of the two is a [Version](concepts.md#version) with its own file. This step chooses the **Profile**, the rule for which Release to grab, that a new Movie and a new Series get for each. Settings calls 4K **UHD**.

A new Movie and a new Series each need at least one. If you're not sure, choose **HD** for both and leave UHD on **None**: you can still add a 4K Version to any Title later. **None** means a new Title starts without that Version. A change saves at once.

### 7. Profiles (optional)

You can skip this step: the Profiles your Version defaults use are on already. Every Profile you have is listed, ticked while it is enabled, and under them the wizard lists suggestions that fit: the Original-Language twin of each default (HD gives HD Original) and Any for each HD default. Tick one to add it. Settings > Profiles lists every suggestion ([Concepts](concepts.md#profile) explains the recipes) and looks like this:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/07-profiles-dark.png">
  <img alt="Settings, Profiles: the Version defaults, then the Profiles with their qualities, sizes and where Upgrades stop" src="images/07-profiles-light.png">
</picture>

Each Profile also has a **Cutoff** and size limits. Neither needs setting now. After setup, open a Profile in Settings > Profiles (the sheet below shows them):

- **Cutoff:** **Good enough at** names a quality, and **Upgrade until Score** a Score. Once a file reaches both, Kestrel stops upgrading it. A Profile with no Cutoff never stops ([Upgrade](concepts.md#upgrade)).
- **Size limits:** **Size per episode** and **Size per Movie** give the smallest and the largest a Release may be, in GB. Leave a side empty for no limit there.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/13-profile-sheet-dark.png">
  <img alt="A Profile's sheet: the qualities best first with the cutoff marked, then Good enough at, Upgrade until Score, Minimum Score and the size limits" src="images/13-profile-sheet-light.png">
</picture>

### 8. Adopt existing library (optional)

If you already have files in those folders, Kestrel can scan them and take them in, so it doesn't download them again. Skip this for now if the library is empty. [Moving from Radarr and Sonarr](moving-from-radarr-and-sonarr.md) covers it in detail.

### 9. Summary (required)

The last step lists what is set up. Choose **Finish Setup**, and you land on Home. If a required step was missed, Finish names it instead. The links in the step, to **Home**, to **Health** and to **Profiles**, finish setup first and then open that place. Media servers are not a step: Kestrel works without Jellyfin or Plex, and you connect them later in Settings > Media servers.

**Stats**, under **More**, has the figures and charts for the last 7, 30 or 90 days: what finished downloading, how each indexer did, the download client, quality and storage, and who asked for what.

Home shows what needs you, what is downloading and what is coming this week, and on a computer a row of posters under **Recently added**. A phone has a tab bar at the foot: **Home**, **Library**, **Search**, **Activity** and **More**, which holds every other screen, the theme and **Log Out**. The phone's Library is a grid of posters under **All**, **Movies**, **Series** and **Wanted**.

Now look at **More** at the end of the top bar (on a phone, the **More** tab). A dot on it means something is wrong: open **Health** there to see what. **Health** says **All checks OK** when the download client, the indexer and the disks are fine.

## Add your first Title

Choose **+** at the top of the Library (on a phone, the **Search** tab), or press <kbd>⌘</kbd> <kbd>K</kbd> (<kbd>Ctrl</kbd> <kbd>K</kbd> on Windows and Linux; **Search or add** in the top bar opens the same menu), and type a name. The menu searches your Library, its commands and TMDB together; **Add Title…** searches TMDB alone. Each result's second line tells two of one name apart: Movie or Series, the network or studio, the country, the seasons or the runtime, and its TMDB score with the votes behind it. Titles you already have say "In Library" and open instead.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/05-add-title-dark.png">
  <img alt="The command menu searching for Paddington, with results for three Movies and a Series" src="images/05-add-title-light.png">
</picture>

When a name doesn't find it, type or paste an id or a link instead: from TMDB (`tmdb:1396` or a themoviedb.org link), TheTVDB (`tvdb:81189` or a thetvdb.com link, Series only) or IMDb (`tt0903747` or an imdb.com link). A TheTVDB id finds a Series only when TMDB lists that id too; if nothing comes up, use the TMDB or IMDb one. The same works where you pick a match while [adopting](moving-from-radarr-and-sonarr.md).

A Series marked **Not Found on TheTVDB** is one whose episodes Kestrel can't look up by itself. Choose it and paste its TheTVDB link or id; once saved, you can add it. Kestrel remembers it, also for a later Request. If you entered the wrong one, open the result again and paste the right one.

Choose a result (<kbd>↵</kbd>) and its page opens inside the menu, with its poster, facts and overview over the choices. They start from your defaults, and a choice you change says **Changed**. Each choice opens its own list: choose one (<kbd>↵</kbd>) to pick it and return, and <kbd>Esc</kbd> goes back one step (at the first step it closes the menu).

- **HD** and **4K:** one row each. A row's list holds **Off** (no Version) and the Profiles of that resolution; each row you switch on gets its own file, under the Profile you pick. At least one has to be on.
- **Monitor** (Series only): which episodes to want: all of them, only future ones, the first or latest season, a pick of seasons, or none.
- **Root Folder:** where the Title is filed, the first one unless you pick another.

Choose **Add Movie** or **Add Series** (or press <kbd>⌘</kbd> <kbd>↵</kbd>); its second line sums up what will be added. The menu closes and a Toast confirms, with a link to the Title. <kbd>⌘</kbd> <kbd>↵</kbd> on a result in the list adds it with the defaults without opening its page. On a phone the page slides in with a **Back** button, and **Add** stays at the bottom.

## What Kestrel does next

You don't need to do anything else. Kestrel does this on its own:

1. **Searches.** A new Title is searched straight away. After that, Kestrel searches what is [Wanted](concepts.md#wanted) on [a schedule](concepts.md#how-often-kestrel-searches).
2. **Scores and grabs.** From the Releases the indexer lists, Kestrel picks the best one that fits the Version's Profile and sends it to SABnzbd.
3. **Follows the download.** Activity shows each Grab from Searching to Downloading, with progress. A download that makes no progress is flagged as stuck ([Troubleshooting](troubleshooting.md#a-download-is-stuck)).
4. **Imports.** When SABnzbd is done, Kestrel hardlinks the file into the Title's folder under your root folder and names it by its fixed scheme, such as `Paddington (2014) {tmdb-116149}/Paddington (2014) {tmdb-116149} - [Bluray-1080p][German DL]…-GROUP.mkv`.
5. **Tells your media server.** If you have connected Jellyfin or Plex in Settings > Media servers, Kestrel asks it to refresh.
6. **Keeps upgrading.** If a better Release appears later, Kestrel replaces the file, until it reaches the Cutoff of the Version's Profile, if you set one.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/04-series-dark.png">
  <img alt="A Series page: the poster with its Search button beside one season's episodes" src="images/04-series-light.png">
</picture>

The Title page has **‹ Library**, the poster with one button that searches what is Wanted and the Monitored button, and the **…** menu beside the name. The button shows only while something is Wanted: it says how many episodes it searches, or, for a Movie with one Wanted Version, its resolution, such as **Search HD**. A phone has the same, with a small poster beside the facts, and **‹ Library** and **…** at the top.

A Series shows one season at a time: a button picks it, the page starts on the newest season that has aired something, and a link to a season or an episode picks that one. Each episode says its state in words; open it for its actions and file details. On a computer, pointing at an episode shows a box to tick it. **All**, **Wanted**, **Downloading** and **Not aired** filter the episodes and the seasons offered, and the season's **…** menu searches the season. Under the episodes, each Version has a card: its resolution and Profile, a bar of its episodes, what it holds or is waiting for, and its next step, such as **Search Now** or **Search for Upgrade**.

To search by hand, open the **…** menu beside the name, of a season or of an episode, or tick several episodes and use the **…** menu of the bar: **Manual Search…** lists every Release, so you can choose one yourself. For chosen episodes that includes the season packs that hold them.

A manual search ends after 45 seconds at the latest. It then lists what came in and names each indexer that did not finish, with **retry** beside it. Opening the same search again within 5 minutes shows what was just found, without using up your indexers' daily limits, unless an indexer failed or did not finish. The line under the heading says how many indexers were asked and when; **Search Again** and **retry** always ask them.

**Upcoming** is the timeline of what is airing or being released, from the last two weeks to the next two months, and where each one stands. Narrow it with the filter field (press `/`) or the Filter button: free text matches the Title and the episode's name, `kind:movie` or `kind:series` picks a kind, `is:wanted` and `is:imported` pick what is still to find or already in the Library, and a minus excludes (`-is:imported`). `?q=` in the address holds the filter, and a new session starts from the defaults in Settings > General > Display. On every screen with a filter field, the × in the field, Escape in it, or **Clear All** at the top of the Filter menu empties the whole filter.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/06-upcoming-dark.png">
  <img alt="Upcoming: a timeline of episodes and Movie releases around today" src="images/06-upcoming-light.png">
</picture>

## Where to go next

- Make Kestrel fit your household: [Settings in the app](configuration.md#settings-in-the-app) lists what you can change and where.
- Connect Jellyfin or Plex in Settings > Media servers, so new files show up at once.
- Using Silo? [Kestrel's Silo plugin](configuration.md#silo-requests) sends its Requests to Kestrel.
- Coming from Radarr and Sonarr? [Moving from Radarr and Sonarr](moving-from-radarr-and-sonarr.md).
- Want the same setup every time? Declare it in a [Config File](configuration.md#the-config-file).
- Something not working? [Troubleshooting](troubleshooting.md).
