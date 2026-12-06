package acquire

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire/db"
	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/indexers"
)

// BlockEntry is a Release to never grab again.
type BlockEntry struct {
	ReleaseName string
	IndexerID   int64
	GUID        string
	PublishedAt time.Time
	Size        int64
	Reason      string
	// TitleID and GrabID say what it was blocked for, when known.
	TitleID   int64
	VersionID int64
	GrabID    int64
}

// Block adds an entry to the global Blocklist. Entries never expire; they are
// removed by hand.
func (s *Service) Block(ctx context.Context, e BlockEntry) error {
	_, err := db.New(s.st.Write()).InsertBlocklist(ctx, db.InsertBlocklistParams{
		ReleaseName: e.ReleaseName, IndexerID: e.IndexerID, Guid: e.GUID, PublishedAt: ts(e.PublishedAt), Size: e.Size,
		Reason: e.Reason, TitleID: nullID(e.TitleID), GrabID: nullID(e.GrabID), CreatedAt: ts(s.clock()),
	})
	if err == nil {
		s.hist.Record(ctx, history.Event{
			Kind: history.Blocklisted, TitleID: e.TitleID, VersionID: e.VersionID, GrabID: e.GrabID,
			Message: "Blocklisted " + e.ReleaseName + ": " + e.Reason, Reason: e.Reason,
		})
	}
	return err
}

// BlockRelease puts a Release of a search on the Blocklist, for the Title of the Version it was found for. It
// returns ErrReleaseExpired once the search result has left the cache, and library.ErrNotFound for an unknown Version.
func (s *Service) BlockRelease(ctx context.Context, versionID int64, releaseID, reason string) error {
	titleID, err := s.lib.TitleOfVersion(ctx, versionID)
	if err != nil {
		return err
	}
	e, ok := s.cache.get(s.clock(), releaseID)
	if !ok || e.titleID != titleID {
		return ErrReleaseExpired
	}
	return s.Block(ctx, BlockEntry{
		ReleaseName: e.raw.Title, IndexerID: e.raw.IndexerID, GUID: e.raw.GUID, PublishedAt: e.raw.PublishDate, Size: e.raw.Size,
		Reason: reason, TitleID: titleID, VersionID: versionID,
	})
}

// Blocked is one Blocklist entry.
type Blocked struct {
	ID          int64
	ReleaseName string
	IndexerID   int64
	Reason      string
	Size        int64
	PublishedAt time.Time
	CreatedAt   time.Time
	// TitleID and GrabID are 0 when the Title or Grab is gone or was never known.
	TitleID int64
	GrabID  int64
}

// Blocklist lists the entries newest first; a non-zero titleID narrows it to one Title.
func (s *Service) Blocklist(ctx context.Context, titleID int64) ([]Blocked, error) {
	var filter any
	if titleID != 0 {
		filter = titleID
	}
	rows, err := db.New(s.st.Read()).ListBlocklist(ctx, filter)
	if err != nil {
		return nil, err
	}
	out := make([]Blocked, 0, len(rows))
	for _, r := range rows {
		out = append(out, Blocked{
			ID: r.ID, ReleaseName: r.ReleaseName, IndexerID: r.IndexerID, Reason: r.Reason, Size: r.Size,
			PublishedAt: parseTime(r.PublishedAt), CreatedAt: parseTime(r.CreatedAt), TitleID: r.TitleID.Int64, GrabID: r.GrabID.Int64,
		})
	}
	return out, nil
}

// ErrBlockNotFound is returned when removing a Blocklist entry that does not exist.
var ErrBlockNotFound = errors.New("blocklist entry not found")

// Unblock removes an entry, so the Release can be grabbed again.
func (s *Service) Unblock(ctx context.Context, id int64) error {
	// The entry is read first: once deleted its Release name is gone, and the Log entry names it.
	var gone *Blocked
	if all, err := s.Blocklist(ctx, 0); err == nil {
		for i := range all {
			if all[i].ID == id {
				gone = &all[i]
			}
		}
	}
	n, err := db.New(s.st.Write()).DeleteBlocklist(ctx, id)
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrBlockNotFound
	}
	ev := history.Event{Kind: history.BlocklistRemoved, Message: "Took a Release off the Blocklist", Reason: "taken off the Blocklist by hand: it can be grabbed again"}
	if gone != nil {
		ev.Message = "Took " + gone.ReleaseName + " off the Blocklist"
		ev.TitleID, ev.GrabID = gone.TitleID, gone.GrabID
		ev.Data, _ = json.Marshal(map[string]any{"blocklist_id": id, "release": gone.ReleaseName, "blocked_for": gone.Reason})
	}
	s.hist.Record(ctx, ev)
	return nil
}

const (
	sameReleaseWindow = 2 * time.Minute
	sameReleaseSize   = 2 << 20
)

// sameRelease is the *arr rule for one Release posted to two Indexers: the same
// name, posted within two minutes, with a size within two megabytes.
func sameRelease(nameA string, atA time.Time, sizeA int64, nameB string, atB time.Time, sizeB int64) bool {
	return nameA == nameB && atA.Sub(atB).Abs() <= sameReleaseWindow && abs(sizeA-sizeB) <= sameReleaseSize
}

// blocklisted applies the *arr rule: the same indexer's GUID, or the same title
// posted at the same time, or the same title from another indexer posted within
// two minutes with a size within two megabytes.
func (s *Service) blocklisted(ctx context.Context, r indexers.Release) (bool, error) {
	rows, err := db.New(s.st.Read()).FindBlocklisted(ctx, db.FindBlocklistedParams{IndexerID: r.IndexerID, Guid: r.GUID, ReleaseName: r.Title})
	if err != nil {
		return false, err
	}
	for _, row := range rows {
		if row.IndexerID == r.IndexerID && row.Guid == r.GUID {
			return true, nil
		}
		if row.ReleaseName != r.Title {
			continue
		}
		gap := parseTime(row.PublishedAt).Sub(r.PublishDate)
		if row.IndexerID == r.IndexerID && gap == 0 {
			return true, nil
		}
		if row.IndexerID != r.IndexerID && sameRelease(row.ReleaseName, parseTime(row.PublishedAt), row.Size, r.Title, r.PublishDate, r.Size) {
			return true, nil
		}
	}
	return false, nil
}

func abs(n int64) int64 {
	if n < 0 {
		return -n
	}
	return n
}

// BlockFile puts the Release a file of the Version came from on the Blocklist, unless it is there already: the Grab's
// Release when the file came from one that is still known, else the file's release name alone. It returns that name.
func (s *Service) BlockFile(ctx context.Context, titleID, versionID, fileID int64, reason string) (string, error) {
	q := db.New(s.st.Read())
	f, err := q.GetFileOrigin(ctx, fileID)
	if err != nil {
		return "", err
	}
	e := BlockEntry{ReleaseName: f.ReleaseName, Reason: reason, TitleID: titleID, VersionID: versionID}
	if f.GrabID.Valid {
		g, err := q.GetGrab(ctx, f.GrabID.Int64)
		switch {
		case err == nil:
			e.ReleaseName, e.IndexerID, e.GUID, e.PublishedAt, e.Size, e.GrabID = g.ReleaseName, g.IndexerID, g.ReleaseGuid, parseTime(g.PublishedAt), g.Size, g.ID
		case !errors.Is(err, sql.ErrNoRows):
			return "", err
		}
	}
	found, err := q.FindBlocklisted(ctx, db.FindBlocklistedParams{IndexerID: e.IndexerID, Guid: e.GUID, ReleaseName: e.ReleaseName})
	if err != nil {
		return "", err
	}
	for _, b := range found {
		// An entry without a GUID matches every other one on (0, ""): only its name counts.
		if b.ReleaseName == e.ReleaseName || e.GUID != "" {
			return e.ReleaseName, nil
		}
	}
	return e.ReleaseName, s.Block(ctx, e)
}
