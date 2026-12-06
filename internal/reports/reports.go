// Package reports keeps the Reports: problems someone reported with a Version's file, such as from Silo's "Report an
// issue". A Report covers a Movie's file, a season's or an episode's, in the one Version whose file was played. Kestrel
// blocklists the Release each file came from and searches for another one at once. While the Report is open its files
// stay in place, and any acceptable Release replaces them whatever its Score or the Cutoff (library reads the marks
// from this package's tables). A Report reads as resolved once every unit it covers holds a new file.
//
// reports owns the reports and report_units tables. It calls library and acquire.
package reports

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/probe"
	"github.com/hyprsh/kestrel/internal/reports/db"
	"github.com/hyprsh/kestrel/internal/resolution"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/store"
)

// Target is what a Report is about.
type Target string

const (
	Movie   Target = "movie"
	Series  Target = "series"
	Season  Target = "season"
	Episode Target = "episode"
)

// Status is whether a Report still waits for a new file.
type Status string

const (
	Open     Status = "open"
	Resolved Status = "resolved"
)

// Unsupported is a Report Kestrel cannot act on, such as one about a Title it does not have; Reason says why in one
// sentence. Nothing is stored.
type Unsupported struct{ Reason string }

func (e *Unsupported) Error() string { return e.Reason }

func unsupported(format string, a ...any) error { return &Unsupported{fmt.Sprintf(format, a...)} }

// ErrNotFound is a Report that does not exist, or whose Version was removed since.
var ErrNotFound = errors.New("report not found")

// Input is a Report as the source sends it.
type Input struct {
	Source, SourceRef string
	Kind              library.Kind
	TMDBID, TVDBID    int
	Target            Target
	// Season and Episode name a season or an episode, in the numbering Numbering names ("tvdb", "tmdb"; "" when the
	// source cannot tell). EpisodeTVDBID, else AirDate (YYYY-MM-DD), finds an episode numbered another way.
	Season, Episode int
	Numbering       string
	EpisodeTVDBID   int
	AirDate         string
	// Resolution is the resolution of the file played, such as "2160p", when the source knows it: it picks the
	// Version when the Title has several.
	Resolution string
	Category   string
	Reporter   string
	Message    string
}

// Report is a stored Report.
type Report struct {
	ID                int64
	Source, SourceRef string
	TitleID           int64
	VersionID         int64
	Slot              slot.Slot
	Target            Target
	// Season and Episode are TheTVDB's numbers, 0 where the target has none.
	Season, Episode int
	Category        string
	Reporter        string
	Message         string
	Status          Status
	// Note says what Kestrel did last, for the admin.
	Note                 string
	CreatedAt, UpdatedAt time.Time
}

// Acquirer is what reports needs from acquire.
type Acquirer interface {
	BlockFile(ctx context.Context, titleID, versionID, fileID int64, reason string) (string, error)
	StartUpgradeSearch(ctx context.Context, versionID int64, scope library.Scope, finished func(acquire.Finished)) (bool, error)
}

// Deps are the modules reports calls.
type Deps struct {
	Store   *store.Store
	Clock   func() time.Time
	Library *library.Service
	Acquire Acquirer
}

// Service takes Reports and reports on them.
type Service struct{ d Deps }

// New returns a Service.
func New(d Deps) *Service {
	if d.Clock == nil {
		d.Clock = time.Now
	}
	return &Service{d: d}
}

func ts(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// unit is one thing a Report covers: the Movie (episode 0) or an episode, with the file holding it now (0 for none).
type unit struct {
	episodeID int64
	fileID    int64
	release   string
}

// Submit takes a Report on: it stores it, blocklists the Release of every file it covers and starts a search for
// another one. A retry of a stored (source, source_ref) returns the stored Report with created false. A Report
// Kestrel cannot act on is an *Unsupported error.
func (s *Service) Submit(ctx context.Context, in Input) (r Report, created bool, err error) {
	if r, err := s.Find(ctx, in.Source, in.SourceRef); !errors.Is(err, ErrNotFound) {
		return r, false, err
	}
	if in.Target == Series {
		return Report{}, false, unsupported("Kestrel replaces the file of a movie, a season or an episode; report the season or the episode instead of the whole series.")
	}
	titleID, ok, err := s.d.Library.Find(ctx, in.Kind, in.TMDBID, in.TVDBID)
	if err != nil {
		return Report{}, false, err
	}
	if !ok {
		return Report{}, false, unsupported("Kestrel does not have this title.")
	}
	versionID, units, err := s.pick(ctx, titleID, in)
	if err != nil {
		return Report{}, false, err
	}
	plain := make([]unit, len(units))
	for i, u := range units {
		plain[i] = u.unit
	}
	// Blocklisted before the Report is stored, so a retry that finds the Report finds its Releases blocked too.
	blocked, err := s.block(ctx, titleID, versionID, in.Category, plain)
	if err != nil {
		return Report{}, false, err
	}

	now := s.d.Clock()
	tx, err := s.d.Store.Write().BeginTx(ctx, nil)
	if err != nil {
		return Report{}, false, err
	}
	defer tx.Rollback()
	w := db.New(tx)
	season, episode := sql.NullInt64{}, sql.NullInt64{}
	if in.Target != Movie {
		season = sql.NullInt64{Int64: int64(in.Season), Valid: true}
	}
	if in.Target == Episode {
		episode = sql.NullInt64{Int64: int64(units[0].number), Valid: true}
		season = sql.NullInt64{Int64: int64(units[0].season), Valid: true}
	}
	id, err := w.InsertReport(ctx, db.InsertReportParams{
		Source: in.Source, SourceRef: in.SourceRef, VersionID: versionID, Target: string(in.Target), Season: season, Episode: episode,
		Category: in.Category, Reporter: in.Reporter, Message: in.Message, Note: blockedNote("", blocked, searching), CreatedAt: ts(now), UpdatedAt: ts(now),
	})
	if err != nil {
		return Report{}, false, err
	}
	for _, u := range units {
		if err := w.InsertReportUnit(ctx, db.InsertReportUnitParams{ReportID: id, EpisodeID: nullID(u.episodeID), FileID: nullID(u.fileID)}); err != nil {
			return Report{}, false, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Report{}, false, err
	}
	if err := s.search(ctx, id, versionID, plain, "", blocked); err != nil {
		return Report{}, false, err
	}
	r, err = s.Get(ctx, id)
	return r, true, err
}

// numbered is a unit with its episode's numbers.
type numbered struct {
	unit
	season, number int
}

// pick finds the units the Report covers in each of the Title's Versions and keeps the one Version whose file was
// played: the only one with a file there, else the one whose files have the resolution reported.
func (s *Service) pick(ctx context.Context, titleID int64, in Input) (int64, []numbered, error) {
	view := library.View{Now: s.d.Clock()}
	d, err := s.d.Library.Get(ctx, titleID, view)
	if err != nil {
		return 0, nil, err
	}
	held := map[int64][]numbered{} // by Version
	probes := map[int64][]string{}
	if in.Target == Movie {
		if d.Kind != library.Movie {
			return 0, nil, unsupported("Kestrel has this title as a series, not a movie.")
		}
		for _, v := range d.Versions {
			if v.File != nil {
				held[v.ID] = []numbered{{unit: unit{fileID: v.File.ID, release: v.File.ReleaseName}}}
				probes[v.ID] = []string{v.File.Probe}
			}
		}
	} else {
		eps, err := s.d.Library.Episodes(ctx, titleID, view)
		if err != nil {
			return 0, nil, err
		}
		scope, err := episodesOf(eps, in)
		if err != nil {
			return 0, nil, err
		}
		for _, v := range d.Versions {
			for _, ep := range scope {
				if c := ep.Cells[v.Slot]; c != nil && c.File != nil {
					held[v.ID] = append(held[v.ID], numbered{unit{ep.ID, c.File.ID, c.File.ReleaseName}, ep.Season, ep.Number})
					probes[v.ID] = append(probes[v.ID], c.File.Probe)
				}
			}
		}
	}
	var ids []int64
	for _, v := range d.Versions {
		if len(held[v.ID]) > 0 {
			ids = append(ids, v.ID)
		}
	}
	if len(ids) > 1 {
		if class, ok := classOf(in.Resolution); ok {
			ids = slices.DeleteFunc(ids, func(id int64) bool {
				return !slices.ContainsFunc(probes[id], func(p string) bool { c, known := probeClass(p); return !known || c == class })
			})
		}
	}
	switch len(ids) {
	case 0:
		return 0, nil, unsupported("Kestrel holds no file for it.")
	case 1:
		return ids[0], held[ids[0]], nil
	}
	return 0, nil, unsupported("Kestrel holds more than one Version of it and cannot tell which one was played.")
}

// episodesOf finds the episodes a season or episode Report names. Kestrel numbers episodes as TheTVDB does: an
// episode numbered another way is found by its air date.
func episodesOf(eps []library.Episode, in Input) ([]library.Episode, error) {
	var out []library.Episode
	switch {
	case in.Target == Season:
		for _, ep := range eps {
			if ep.Season == in.Season {
				out = append(out, ep)
			}
		}
	case in.Numbering == "" || in.Numbering == "tvdb":
		for _, ep := range eps {
			if ep.Season == in.Season && ep.Number == in.Episode {
				out = append(out, ep)
			}
		}
	case in.EpisodeTVDBID != 0:
		for _, ep := range eps {
			if ep.TVDBID == in.EpisodeTVDBID {
				out = append(out, ep)
			}
		}
	case in.AirDate != "":
		for _, ep := range eps {
			if ep.AirDate != nil && ep.AirDate.Format(time.DateOnly) == in.AirDate {
				out = append(out, ep)
			}
		}
		if len(out) > 1 {
			out = nil
		}
	}
	if len(out) == 0 {
		return nil, unsupported("Kestrel cannot find this %s of the series.", in.Target)
	}
	return out, nil
}

// classOf is the resolution class of a resolution such as "2160p".
func classOf(res string) (resolution.Class, bool) {
	h, err := strconv.Atoi(strings.TrimSuffix(res, "p"))
	if err != nil {
		return 0, false
	}
	return resolution.OfHeight(h)
}

// probeClass is the resolution class of a file's stored probe.
func probeClass(snapshot string) (resolution.Class, bool) {
	var info probe.Info
	if json.Unmarshal([]byte(snapshot), &info) != nil || info.Width == 0 && info.Height == 0 {
		return 0, false
	}
	return resolution.OfSize(info.Width, info.Height), true
}

func nullID(id int64) sql.NullInt64 { return sql.NullInt64{Int64: id, Valid: id != 0} }

// What a Report's note says after its Releases were blocklisted.
const (
	searching   = "Searching for another release."
	notFound    = "No other acceptable release found yet; Kestrel keeps looking."
	notSearched = "Kestrel searches for another release once the Title is monitored and nothing is downloading for it."
)

// blockedNote is the note of a Report whose Releases were blocklisted; lead starts it, as "Reopened. ".
func blockedNote(lead string, blocked []string, then string) string {
	return lead + "Blocklisted " + strings.Join(blocked, ", ") + ". " + then
}

// block blocklists the Release of each unit's file and returns their names.
func (s *Service) block(ctx context.Context, titleID, versionID int64, category string, units []unit) ([]string, error) {
	var blocked []string
	for _, u := range units {
		if u.fileID == 0 {
			continue
		}
		name, err := s.d.Acquire.BlockFile(ctx, titleID, versionID, u.fileID, "Reported: "+category)
		if err != nil {
			return nil, err
		}
		if !slices.Contains(blocked, name) {
			blocked = append(blocked, name)
		}
	}
	return blocked, nil
}

// search starts a search for another Release for the units and keeps the Report's note on what came of it.
func (s *Service) search(ctx context.Context, id, versionID int64, units []unit, lead string, blocked []string) error {
	var scope library.Scope
	for _, u := range units {
		if u.episodeID != 0 {
			scope.EpisodeIDs = append(scope.EpisodeIDs, u.episodeID)
		}
	}
	started, err := s.d.Acquire.StartUpgradeSearch(ctx, versionID, scope, func(f acquire.Finished) {
		note := blockedNote(lead, blocked, notFound)
		if len(f.Grabbed) > 0 {
			note = "Grabbed " + strings.Join(f.Grabbed, ", ") + ". It replaces the reported file once it is imported."
		}
		_ = s.setNote(context.WithoutCancel(ctx), id, note)
	})
	if err != nil || started {
		return err
	}
	return s.setNote(ctx, id, blockedNote(lead, blocked, notSearched))
}

func (s *Service) setNote(ctx context.Context, id int64, note string) error {
	return db.New(s.d.Store.Write()).SetOpenReportNote(ctx, db.SetOpenReportNoteParams{Note: note, UpdatedAt: ts(s.d.Clock()), ID: id})
}

// Get reads a Report with its current status.
func (s *Service) Get(ctx context.Context, id int64) (Report, error) {
	row, err := db.New(s.d.Store.Read()).GetReport(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return Report{}, ErrNotFound
	}
	if err != nil {
		return Report{}, err
	}
	return s.view(ctx, row)
}

// Find reads the Report stored for a (source, source_ref), or ErrNotFound.
func (s *Service) Find(ctx context.Context, source, ref string) (Report, error) {
	row, err := db.New(s.d.Store.Read()).GetReportBySource(ctx, db.GetReportBySourceParams{Source: source, SourceRef: ref})
	if errors.Is(err, sql.ErrNoRows) {
		return Report{}, ErrNotFound
	}
	if err != nil {
		return Report{}, err
	}
	return s.view(ctx, db.GetReportRow(row))
}

// OpenOfTitle lists the open Reports of a Title, oldest first.
func (s *Service) OpenOfTitle(ctx context.Context, titleID int64) ([]Report, error) {
	rows, err := db.New(s.d.Store.Read()).ListOpenReportsOfTitle(ctx, titleID)
	if err != nil {
		return nil, err
	}
	out := make([]Report, 0, len(rows))
	for _, row := range rows {
		r, err := s.view(ctx, db.GetReportRow(row))
		if err != nil {
			return nil, err
		}
		if r.Status == Open {
			out = append(out, r)
		}
	}
	return out, nil
}

// current reads the units of a Report with the file holding each now. replaced is true once every unit holds a file
// other than the one reported; names are those files' release names.
func (s *Service) current(ctx context.Context, id, titleID, versionID int64) (units []unit, replaced bool, names []string, err error) {
	rows, err := db.New(s.d.Store.Read()).ListReportUnits(ctx, id)
	if err != nil {
		return nil, false, nil, err
	}
	view := library.View{Now: s.d.Clock()}
	d, err := s.d.Library.Get(ctx, titleID, view)
	if err != nil {
		return nil, false, nil, err
	}
	var version *library.Version
	for i := range d.Versions {
		if d.Versions[i].ID == versionID {
			version = &d.Versions[i]
		}
	}
	if version == nil {
		return nil, false, nil, ErrNotFound
	}
	var cells map[int64]*library.EpisodeCell
	if d.Kind == library.Series {
		eps, err := s.d.Library.Episodes(ctx, titleID, view)
		if err != nil {
			return nil, false, nil, err
		}
		cells = map[int64]*library.EpisodeCell{}
		for _, ep := range eps {
			cells[ep.ID] = ep.Cells[version.Slot]
		}
	}
	replaced = true
	for _, row := range rows {
		u := unit{episodeID: row.EpisodeID.Int64}
		switch c := cells[u.episodeID]; {
		case !row.EpisodeID.Valid && version.File != nil:
			u.fileID, u.release = version.File.ID, version.File.ReleaseName
		case c != nil && c.File != nil:
			u.fileID, u.release = c.File.ID, c.File.ReleaseName
		}
		if u.fileID == 0 || u.fileID == row.FileID.Int64 {
			replaced = false
		} else if !slices.Contains(names, u.release) {
			names = append(names, u.release)
		}
		units = append(units, u)
	}
	return units, replaced, names, nil
}

// view turns a stored Report into one with its current status: an open Report whose units all hold new files is
// resolved now, and stored so.
func (s *Service) view(ctx context.Context, row db.GetReportRow) (Report, error) {
	r := Report{
		ID: row.ID, Source: row.Source, SourceRef: row.SourceRef, TitleID: row.TitleID, VersionID: row.VersionID, Slot: slot.Slot(row.Slot),
		Target: Target(row.Target), Season: int(row.Season.Int64), Episode: int(row.Episode.Int64), Category: row.Category,
		Reporter: row.Reporter, Message: row.Message, Status: Status(row.Status), Note: row.Note,
		CreatedAt: parseTime(row.CreatedAt), UpdatedAt: parseTime(row.UpdatedAt),
	}
	if r.Status != Open {
		return r, nil
	}
	_, replaced, names, err := s.current(ctx, r.ID, r.TitleID, r.VersionID)
	if err != nil || !replaced {
		return r, err
	}
	r.Status, r.Note, r.UpdatedAt = Resolved, "Replaced with "+strings.Join(names, ", ")+".", s.d.Clock()
	return r, db.New(s.d.Store.Write()).SetReportStatus(ctx, db.SetReportStatusParams{Status: string(r.Status), Note: r.Note, UpdatedAt: ts(r.UpdatedAt), ID: r.ID})
}

// SetStatus opens or resolves a Report from the source. Resolving one that is open stops the search for another
// release; nothing is taken off the Blocklist. Opening a resolved one means its new files are bad too: they are
// blocklisted and replaced in turn.
func (s *Service) SetStatus(ctx context.Context, id int64, status Status) (Report, error) {
	r, err := s.Get(ctx, id)
	if err != nil || r.Status == status {
		return r, err
	}
	switch status {
	case Resolved:
		err = db.New(s.d.Store.Write()).SetReportStatus(ctx, db.SetReportStatusParams{
			Status: string(Resolved), Note: "Closed. Kestrel stopped looking for another release.", UpdatedAt: ts(s.d.Clock()), ID: id,
		})
	case Open:
		err = s.reopen(ctx, r)
	default:
		return Report{}, fmt.Errorf("reports: unknown status %q", status)
	}
	if err != nil {
		return Report{}, err
	}
	return s.Get(ctx, id)
}

// reopen marks the files the Report's units hold now as reported and replaces them.
func (s *Service) reopen(ctx context.Context, r Report) error {
	units, _, _, err := s.current(ctx, r.ID, r.TitleID, r.VersionID)
	if err != nil {
		return err
	}
	blocked, err := s.block(ctx, r.TitleID, r.VersionID, r.Category, units)
	if err != nil {
		return err
	}
	const lead = "Reopened. "
	tx, err := s.d.Store.Write().BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	w := db.New(tx)
	for _, u := range units {
		if err := w.SetReportUnitFile(ctx, db.SetReportUnitFileParams{FileID: nullID(u.fileID), ReportID: r.ID, EpisodeID: nullID(u.episodeID)}); err != nil {
			return err
		}
	}
	if err := w.SetReportStatus(ctx, db.SetReportStatusParams{Status: string(Open), Note: blockedNote(lead, blocked, searching), UpdatedAt: ts(s.d.Clock()), ID: r.ID}); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return s.search(ctx, r.ID, r.VersionID, units, lead, blocked)
}

func parseTime(s string) time.Time {
	t, _ := time.Parse(time.RFC3339, s)
	return t
}
