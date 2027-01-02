# Security

Kestrel holds the admin's password, API keys for indexers, download clients and media servers, and the right to move and delete files in the library. Reporting a vulnerability is in the root `SECURITY.md`.

## Logins

- The admin password is hashed with argon2id.
- The session cookie is `HttpOnly` and `SameSite=Lax`, and requests made with it pass a CSRF check.
- `X-Api-Key` works without a session. Failed keys are throttled like failed logins.
- A login header from a reverse proxy is believed only from a trusted address. Trusted proxies are a separate setting from header login.

## Secrets

- A plugin's secrets never leave through the API, which only says which are set.
- Adapters strip the key from errors before they are logged or shown.
- A `GET` never returns a secret, because its JSON is gzipped and the size could give one away (BREACH). What must show one, such as a new API key, answers a `POST`, which is never gzipped.
- The cookies of a YouTube account are a login. Only YouTube's own are kept of the file that is given, not Google's, which would open the whole account. They are in the database, so also in its backups. The API says only whether there are any and whether YouTube accepts them.
- yt-dlp gets the cookies in a file, never as an argument. Each run has its own, readable only by Kestrel's user, in a folder of the config folder that is emptied at startup. It is deleted when the run ends.
- No real names, keys or household details in the repo, tests included.

## Watch history

Kestrel keeps who watched what for every profile on the household's Silo. It is in the database, so also in its backups. It stores profile names, not account names. That includes what the profiles of the API key's own account marked as watched or imported. What is on a profile's Silo watchlist is kept too, without whose it is.

## Outside input

- Release names come from indexers and are untrusted. Every regular expression over them needs a bound. JavaScript cannot interrupt one, so the server reads nothing from a name longer than 512 characters, and runs the parser patterns that can backtrack for seconds on its own matcher, which gives up after 100 ms. New code that runs a regular expression that can backtrack over outside text goes through `server/src/release/index.ts`.
- YouTube links are reduced to their ids and rebuilt before yt-dlp sees them, so nothing else of what was pasted reaches it. Video and channel titles are cleaned for file names, and they and descriptions are escaped for NFO files.
- A channel's pictures are fetched only over HTTPS from YouTube's picture hosts, without following redirects, up to 20 MB, and saved only if they are a JPEG or PNG.
- A video's watch page is fetched over HTTPS from `www.youtube.com` by the video's id, following at most three redirects and only to `www.youtube.com`, and read up to 5 MB for one value: whether the video is made for kids.
- yt-dlp updates itself from its GitHub releases, over HTTPS and against the sums published with them, into the config folder. It runs as Kestrel does, so whoever can publish a yt-dlp release can run code there.
- Music asks MusicBrainz over HTTPS, only while a music Root folder is set, and follows no redirect. An id is used in an address only if it has the form of one, names and types are cut at 500 characters, and an album of more than 1,000 tracks is refused.
- A pasted link to an album is never opened. It is reduced to its id if it is from one of a few known services, and the address built from that is only asked for at MusicBrainz. For YouTube Music alone, yt-dlp is asked for the album's name too.
- An album from YouTube is looked for by its artist and name from MusicBrainz. Of the answers only ids in YouTube's known form are used, and they stand in an address after `--`, so no answer can become an option. Its titles are only compared and shown: folders, files and tags are named after MusicBrainz. ffmpeg gets each tag as one argument, without control characters.
- Album covers are fetched only over HTTPS from the Cover Art Archive and the Internet Archive, following at most four redirects and only to them, up to 20 MB, and saved only if they are a JPEG or PNG.
- The files of a downloaded album are untrusted, their tags too. Links among them are not followed. Tags only say which track a file is; folders and files are named after MusicBrainz, and those names are cleaned. An Import only makes a new folder and never writes into one that is there.
- TRaSH's data is downloaded from GitHub and is untrusted too. The server unpacks only the JSON under `docs/json`, keeps the files it needs if each is at most 8 MB, writes none of them to disk, and takes a set whole or not at all.
