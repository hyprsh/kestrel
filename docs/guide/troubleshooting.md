# Troubleshooting and FAQ

Start with Home. Its **Needs attention** card and **Health** under **More**, which opens the Health screen, name most problems in plain words, and the [Log](#where-are-the-logs-and-backups) says what Kestrel did and why. This page covers the ones that come up most.

## SABnzbd refused the hostname

**Test Connection** says `SABnzbd refused the hostname "sabnzbd"`. SABnzbd refuses a request that asks for it by a name it doesn't know, before it looks at the API key. SABnzbd's log says `Refused connection with hostname "sabnzbd"`.

- **A new install:** add `hostname: sabnzbd` to the `sabnzbd` service in your `compose.yaml`, as in [Getting started](getting-started.md#start-kestrel-and-sabnzbd), before SABnzbd's first start. SABnzbd trusts its own hostname from then on.
- **A SABnzbd that already ran:** in SABnzbd, open Config > Special, add `sabnzbd` to `host_whitelist`, and choose **Save**. Keep what is already there, separated by a comma. Restart SABnzbd if it doesn't take effect at once.

Using SABnzbd's IP address as the URL also works, but a container's address can change. Once SABnzbd accepts the name, "SABnzbd rejected the API key" means the key is wrong: copy it again from SABnzbd's Config > General.

## A download is stuck

Needs attention says "Download of … is stuck". Kestrel flags a Grab when the download client has it paused, or when its downloaded amount hasn't grown for an hour. It clears by itself as soon as the download moves again. The row offers two buttons:

- **Search Again** cancels the download, puts the Release on the Blocklist and searches for the next best Release.
- **Cancel download** cancels it and removes its job and files from the download client, without blocklisting the Release.

Whoever requested the Title sees "Taking longer than usual".

## Silo stopped asking about a Request

Needs attention says "Silo stopped asking about the Request for …. It may have been cancelled in Silo." Silo polls Kestrel for each Request it made, and this one hasn't been polled for over six hours. Choose:

- **Show the Request** to look at it in Requests.
- **End Request** to close it as a rejected Request is closed. Kestrel stops asking for it on Silo's behalf, but the Title and its Versions stay Wanted, since someone else may want them too.
- **Dismiss** to hide the row. It comes back if Silo goes quiet again.

## Imports are copied, not hardlinked

You see this warning in Needs attention: "Imports into /data/media/movies are copied, not moved: the download folder is on another filesystem."

A hardlink is a second name for the same file, so an Import takes no extra space and happens at once. It only works inside one filesystem. When downloads and library sit on different mounts, Kestrel falls back to a verified copy. Nothing fails, but each Import uses double the space until the download is cleaned up.

To fix it, put both under one mount, the way [Getting started](getting-started.md#the-data-layout) shows:

- Mount the same host folder as `/data` in Kestrel and in SABnzbd, not `/downloads` and `/movies` as separate volumes.
- Point SABnzbd's completed folder at a folder inside that mount, such as `/data/usenet/complete`.
- Keep your root folders inside it too, such as `/data/media/movies`.

On Docker, two bind mounts of folders on the same disk are still two mounts. Mount their common parent once.

## Kestrel can't find a finished download

SABnzbd tells Kestrel where a download finished, as a path inside SABnzbd's container. Kestrel opens that same path. If the two containers mount the data folder at different places, the Import stalls.

Mount it at the same container path in both, `/data` in the examples. Kestrel doesn't map paths.

## Permission denied, or a folder is not writable

Needs attention says "Root folder /data/media/movies is not writable", "does not exist (is the drive mounted?)" or an Import fails with "permission denied".

- **A missing folder** is usually a drive that isn't mounted. Mount it and the warning clears within five minutes.
- **A folder Kestrel can't write to** belongs to another user. Kestrel runs as `PUID` and `PGID` (both `1000` by default). Find your own numbers with `id` on the host, set both in Kestrel's and SABnzbd's `environment`, and make sure they own the data folder:

  ```sh
  sudo chown -R 1000:1000 /srv/data
  ```

- **Files Kestrel writes can't be read by Plex or Jellyfin.** Use `UMASK=002` on every container, so files are group-writable, and give your media server the same group.
- **Kestrel can't start and `/config` is the problem.** The entrypoint takes ownership of `/config`. That fails when it is a read-only mount. Mount the Config File [outside `/config`](configuration.md#an-example).

Kestrel never changes ownership of `/data`. That is yours to set.

## Searches and Titles show an error about TMDB or TheTVDB

Kestrel looks up Titles at TMDB (Movies) and TheTVDB (Series). Adding a Title answers `502 upstream_unavailable` when a lookup can't be made. Health shows a warning once a provider has failed for a day, and a blocking one when it rejects the key.

- **If you built Kestrel yourself,** a build has no key embedded. Set `KESTREL_TMDB_API_KEY` and `KESTREL_TVDB_API_KEY`, or enter them in Settings > Library > Provider keys. [Provider keys](configuration.md#provider-keys) lists the order of precedence.
- **If a key is rejected,** check it at the provider and enter it again. A key saved in the UI outranks the variable, so remove a stale one there.
- **If the provider is down,** wait. Nothing is lost, and Kestrel retries.

Health tells you whose key each provider runs on: "Reachable · own key" when you set one (in Settings or the environment), "Reachable · project key" for the key built into the release.

## The server's clock is off

Release ages, the days in Upcoming, sign-in sessions and the times in the Log all follow the server's clock. Kestrel compares it with the time TMDB reports in every answer (the HTTP `Date` header; a quiet Kestrel asks TMDB at least once an hour, so the comparison is never old). Health shows **Clock · In sync**, or "Clock · 3 min behind" when it is out by more than a minute, and adds a warning to Needs attention while it is. Kestrel doesn't set the clock.

- **Fix the host's clock.** Turn on time sync on the machine that runs Docker (`timedatectl set-ntp true` on Linux). A container shares the host's clock, so fixing it in the container does nothing. A virtual machine that was paused or restored from a snapshot often wakes up behind; most hypervisors have a "sync time with host" option.
- **The warning goes by itself** at the next answer from TMDB once the clock is right.
- **No Clock tile?** Kestrel hasn't heard from TMDB since it started (no key, or no network). It appears after the first answer.

## An indexer's daily limit

Many indexers allow only so many API requests, and so many downloads, a day. In Settings > Downloads, each indexer has two optional limits:

- **Seconds between searches:** the least Kestrel waits between two searches of this indexer, 2 by default. A search you start by hand waits half as long. While no daily limit is known, the automatic search waits at least 10 seconds. When an indexer starts answering much slower than usual, Kestrel doubles the wait (up to 30 seconds) until its answers are quick again; Activity says so.
- **API requests per day:** the automatic search stops at 80 % of it. A search you start by hand, a new Title's first search and the RSS feed still go out, so set it a little under your indexer's limit. A limit the indexer itself reports replaces this one.
- **Grabs per day:** once it is reached, Kestrel stops grabbing from that indexer until the UTC day ends.

Health shows how fast the indexers that answer are, from the searches Kestrel really made over the last day ("Answering · 0.6 – 0.9 s" is the range of their median times). With one indexer, Health also shows its searches today ("18 of 100 searches today" when the limit is known), and Activity shows how many each indexer has left. An indexer that says it is rate limiting Kestrel is left alone for as long as it asks.

To stop downloads altogether for a while, such as when you reach a monthly cap, switch off **Grab automatically** in Settings > Downloads > Automatic Grabs. Health then shows "Automatic Grabs are paused". Searches keep running, so Wanted and Upgrade candidates still show up, but nothing is sent to the download client on its own. A Release you grab by hand still goes through. Switch it back on and the next search sweep grabs as usual.

## Nothing is downloading

Check these in order:

1. **Is the Version Wanted?** Open the Title. A Version that is unmonitored, or not out yet (it says "Not out yet"), isn't searched. [Concepts](concepts.md#wanted) says when something counts as released.
2. **Is Grab automatically switched off?** See above.
3. **Is Needs attention asking for something?** A Release in your language may have been held back, because the Profile offers Releases that have only the Original Language ([Concepts](concepts.md#profile)). Accept or dismiss it.
4. **Did the search find a Release that scores well enough?** Open the Title and choose Manual Search. It lists every Release with its Score, and says why one was rejected. "Grab Anyway" overrides most rejections.
5. **Are the download client and indexer healthy?** Health shows each with a status. Settings > Downloads has a **Test** button for each.
6. **Has the indexer run out of API requests or grabs for today?** See above.

## I forgot my password

The only command line Kestrel has resets the admin password and logs every session out. It works while Kestrel is running:

```sh
docker exec -it kestrel kestrel reset-password
```

It asks for the new password. Pass `--password-stdin` to read it from stdin instead.

If a [Config File](configuration.md#the-config-file) declares the account, Kestrel refuses: change the password's environment variable and restart.

## Reading the Log and a failed Grab

Start from the **Log** when something went wrong and you want to know what Kestrel did. The strip at the top shows how many events happened in each four hours of the last days, as columns: gray for events, amber for warnings and red for errors. Hover a column for its counts, and click it to jump the list to that time. A red column is where to look first.

Choose the **Errors** or **Warnings** View at the top of the Log, or type `kind:errors`, to list only those. Click a row to open it. It shows the event's details (the Release, the indexer, the Score and why Kestrel grabbed it) and, for an error, **Same error before**: the times the same error happened earlier, and how often since when. "First time in the Log" means it is new. An error that keeps coming back at similar times usually points at the other side, such as a download client that restarts or a server that sleeps. **Copy Details** copies the event for a bug report.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/11-log-dark.png">
  <img alt="The Log with a failed download opened: its details, and Same error before listing the earlier times" src="images/11-log-light.png">
</picture>

Each TRaSH update has an entry of its own, whether it came from the daily check, **Update from TRaSH** or a new Kestrel version that bundles a newer set; **Started by** says which. Type `kind:trash` to list them. An entry says what TRaSH added, removed and changed in what backs your enabled Profiles (Custom Formats, Scores under your Profile names, and qualities, marked "no effect" where a Profile sets its own), with TRaSH's reason from its commit messages. Changes to profiles you don't use fold into one line. Under them is what the update did to your Library: how many files were re-scored and which way, the Titles that became Wanted, and how many files reached their Cutoff, then a link to the comparison on GitHub. If GitHub couldn't be reached, the entry says so and still lists the changes. A rejected update shows as a warning with the commit and why, and the previous set stays in use. Settings' TRaSH section links to the latest entry with **What changed**.

To follow a single Grab, open **Activity** and choose its row in the History. Its steps run oldest first:

1. **Grabbed:** when, from which indexer and why (by hand, by the search pass, or by the RSS sweep).
2. **Downloaded:** when it started and finished in the download client, its size and the average speed.
3. **Imported** (with the files it wrote and how many it replaced) or **Download failed** or **Import rejected**, with the reason.

Under a failed Grab, **Now** says whether its Release is blocklisted and whether the Title is still Wanted. If it is, Kestrel looks for the next best Release at once, or choose **Search … Now**.

## Where are the logs and backups?

- **What Kestrel did:** the Log screen lists every search, Grab, Import and rename as a sentence with its Title, under a strip of the last days, and you can filter it with the Views at its top (Everything, Errors, Warnings, Grabs, Imports, Adoption, Searches) or the filter field (try `kind:` and `title:`). A change to several Titles at once is one entry there, and each Title's History shows its own part. Scheduled searches that could not run, or could send nothing, are one entry too, with the reason; a reason that lasts is told once a day. Its **...** menu opens the Blocklist. Done and Failed Grabs in Activity reach back 7 days. The Log keeps routine events for 30 days.
- **The server's own output:** `docker logs kestrel` shows what failed, and the events Kestrel adds to the Log, apart from routine ones. Set `KESTREL_LOG_LEVEL=debug` when a search does not grab what you expect or a download does not move: it adds each indexer query, why each search rejected its Releases and which one it picked, and each Grab that moved on in the download client. [Configuration](configuration.md#kestrel_log_level) has the details.
- **Database backups:** `/config/backups/` (the host folder you mount as `/config`, then `backups/`). Kestrel copies the database there before each schema migration (the newest five are kept) and once a day (`kestrel-daily-<timestamp>.db`, the newest seven are kept). Health shows when the last daily one was taken; if it says "no backup yet" or the Backup job shows a failed run, check that `/config` is writable and has room for another copy of the database. To go back to one, stop Kestrel and copy the backup over `/config/kestrel.db`, and delete `kestrel.db-wal` and `kestrel.db-shm` if they are there. Kestrel never downgrades: a database newer than the binary stops startup.
- **Where it keeps everything else:** the database and poster cache are in `/config`. Your media is never in it.

## Common questions

**Does Kestrel do torrents?** No. Kestrel is usenet only, and SABnzbd is the one download client it supports today.

**Does it work with Prowlarr?** Kestrel has no Prowlarr integration. It talks to Newznab indexers directly: add each indexer's Newznab URL and API key in Settings > Downloads.

**Can I change how files are named?** No. Kestrel uses one fixed naming scheme, so that Plex and Jellyfin group a Title's Versions as one item.

**Can a Title have more than two copies?** No. A Title has at most one HD and one 4K [Version](concepts.md#version). Which one plays, and who may watch 4K, is your media server's choice.

**Can I edit the Scores?** No. Custom Formats and Scores come from [TRaSH Guides](https://trash-guides.info), and Kestrel updates them daily unless you switch that off in Settings > Profiles > TRaSH. [Moving from Radarr and Sonarr](moving-from-radarr-and-sonarr.md#what-has-no-equivalent) lists what else is different.

**Something else is wrong.** [Open an issue](https://github.com/hyprsh/kestrel/issues) with your Kestrel version (Settings > About) and the Log lines around the problem. Remove API keys first. Report a security problem privately, as [SECURITY.md](../../SECURITY.md) says.
