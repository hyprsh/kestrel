# The Album is Music's Title, not the Artist

Music's kind of Title is the Album, a MusicBrainz release group. It carries the Versions, Profiles, Wanted state, Grabs, Upgrades and Cutoff. An Artist is followed, has a folder and a page, and adds Albums, but it is not a Title. Lidarr makes the Artist the top entity, with Albums under it like seasons. We chose the Album because indexers post one Release per Album edition, and households judge, want and upgrade a record, not a whole discography. A Version or Cutoff per Artist would apply to a whole discography.

## Considered Options

- **Artist as the Title, Albums as seasons, Tracks as episodes** (Lidarr's shape, mirroring Series). Rejected: a Series Version is filled episode by episode because Releases arrive per episode, but music Releases arrive per Album. A Profile, Slot or Cutoff on an Artist would cover records that have nothing in common.
- **A Pressing (MusicBrainz release) as the Title.** Rejected: a household wants "the album", and a deluxe or remastered Pressing should be able to fill it. Picking a Pressing up front, as Lidarr does, makes the household manage editions by hand.

## Consequences

- An Album belongs to one Artist, the first in its MusicBrainz credit, or to Various Artists for a compilation. Other credited Artists only list it.
- No Pressing is chosen ahead of time. Any official Pressing fills the Album, and the one a Version holds is the best match for its files on Import or Adoption. That Pressing sets which Tracks and Discs the Version should hold. Bootlegs and pseudo-releases never fill an Album.
- A Disc and a Track are never monitored, wanted or grabbed on their own. A music Version holds one file per Track. Single-song downloads are out of v1. Each Track keeps its MusicBrainz recording ID, so a Song kind of Title can be added later next to the Album and can tell which imported Albums already hold it.
- SoulSeek and yt-dlp plugins (#547, #72) are further sources for a Wanted Album, not for single songs.
- A Grab still fills Versions of one Title, so v1 rejects discography packs; backfill comes from searching per Album and from Adoption.
- An Album holds exactly one Version, in no Slot, and Music has no Slots (ADR 0024). Two copies of an Album side by side make Navidrome and Plex list every Track twice, media servers convert lossless to lossy on the fly for phones, and neither need behind ADR 0024 (a Remux archive, a dub) has a music counterpart. The Profile's quality ladder and Cutoff decide what "best" means. A default music Profile in Music settings takes the place of a Slot's default; the add and follow dialogs can pick another, and an Album's Profile can be switched at any time without renaming its files. Music file names carry no Slot label. A second, lossy copy for devices that can't convert is out of v1.
