// Package requests is Kestrel's native, source-neutral Request API (ADR 0004).
// A Request is an ask from outside Kestrel, such as a Silo user, for a Title in
// one or more Slots. It is accepted at once, adds the Title or only its missing
// Versions, never changes an existing Version, and carries who asked and from
// where. Per-Slot status is derived from the Version and its Grabs on every
// read; the only thing kept is when a Slot was first filled with a fitting file,
// so that Completed stays Completed.
//
// requests owns the requests, request_slots and request_seasons tables. It
// calls library, scoring/profiles, metadata and acquire's active Grabs; the
// caller (api) kicks the search sweep when Result.SearchDue says so.
package requests

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/release"
	"github.com/hyprsh/kestrel/internal/requests/db"
	"github.com/hyprsh/kestrel/internal/scoring/profiles"
	"github.com/hyprsh/kestrel/internal/settings/rootfolders"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/slot/slots"
	"github.com/hyprsh/kestrel/internal/store"
)

// Outcome is whether Kestrel took the Request on.
type Outcome string

const (
	Accepted Outcome = "accepted"
	Rejected Outcome = "rejected"
)

// Reason says why a Request was rejected.
type Reason string

const (
	NotOnTVDB        Reason = "not_on_tvdb"
	UnknownTitle     Reason = "unknown_title"
	NoEnabledProfile Reason = "no_enabled_profile"
)

// Status is where a requested Slot stands, derived on every read.
type Status string

const (
	Queued      Status = "queued"
	Downloading Status = "downloading"
	Completed   Status = "completed"
	Failed      Status = "failed"
)

// ValidationError is a malformed Request (the API answers 422).
type ValidationError struct{ Field, Code, Message string }

func (e *ValidationError) Error() string { return e.Field + ": " + e.Message }

func invalid(field, code, msg string) error { return &ValidationError{field, code, msg} }

// SlotInput is a Slot the Request names, with the Profile key it asks for, or "".
type SlotInput struct {
	Slot    slot.Slot
	Profile string
	// Filled says Kestrel added the Slot because the Request named none (it is on for new Titles), so a default Profile
	// another Version already uses leaves the Slot out instead of failing the Request.
	Filled bool
}

// Input is a Request as the source sends it.
type Input struct {
	Source          string
	SourceRequestID string
	RequesterID     string
	RequesterName   string
	Kind            library.Kind
	TMDBID, TVDBID  int
	IMDbID          string
	Slots           []SlotInput
	// RootFolder is the Root folder for a Title the Request creates; empty
	// takes the kind's first.
	RootFolder string
	// Seasons is the Series seasons asked for; nil asks for the whole Series.
	Seasons []int
	// WatchAhead asks for a Series one season at a time (ADR 0019): with no
	// Seasons given, the Request asks for season 1 only and remembers that it
	// is a Watch-ahead Request, so that AddSeason can add the next seasons.
	WatchAhead bool
}

// Download is the live progress of a Slot's active Grab.
type Download struct {
	Phase      string
	BytesTotal int64
	BytesLeft  int64
	ETA        time.Duration
}

// SlotStatus is one requested Slot.
type SlotStatus struct {
	Slot slot.Slot
	// Profile is the Version's Profile (what the Request resolved to, or what
	// an existing Version already had); "" when the Request was rejected first.
	Profile   string
	VersionID int64 // 0 when there is no Version (rejected, or removed since)
	Status    Status
	Label     string
	Download  *Download
	// Stalled is set while the Slot's Grab is a stalled download (the client
	// has it paused, or it has not grown for an hour) or a finished
	// download's Import waits for the environment to be fixed (disk full, a
	// folder not writable).
	Stalled bool
}

// Request is a stored Request with its current status.
type Request struct {
	ID              int64
	Source          string
	SourceRequestID string
	RequesterID     string
	RequesterName   string
	TitleID         int64 // 0 when rejected
	// TitleName is the Library's name for the Title while it is there, else
	// the one stored when the Request came in; "" when Kestrel never learnt one.
	TitleName string
	// HasPoster is whether the Library holds a poster for the Title.
	HasPoster bool
	Outcome   Outcome
	Reason    Reason
	CreatedAt time.Time
	Seasons   []int
	Slots     []SlotStatus
}

// Result is what Submit did.
type Result struct {
	Request Request
	// Created is false when the Request was a retry of one already stored.
	Created bool
	// SearchDue is true when Versions were added or seasons newly monitored:
	// the caller kicks the search sweep.
	SearchDue bool
}

// Deps are the modules requests calls.
type Deps struct {
	Store       *store.Store
	Clock       func() time.Time
	Library     *library.Service
	Profiles    *profiles.Service
	RootFolders *rootfolders.Service
	// Slots lists the Slots, for a Request that names none (ADR 0024). Nil
	// leaves such a Request a validation error.
	Slots interface {
		List(ctx context.Context) ([]slot.Record, error)
	}
	Meta metadata.Provider
	TVDB metadata.TVDBProvider
	// Grabs lists the active Grabs.
	Grabs interface {
		Active(ctx context.Context) ([]acquire.Active, error)
		Stalled(ctx context.Context) ([]acquire.StalledImport, error)
	}
}

// Service accepts and reports Requests.
type Service struct{ d Deps }

// New returns a Service.
func New(d Deps) *Service {
	if d.Clock == nil {
		d.Clock = time.Now
	}
	return &Service{d: d}
}

func ts(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// slotOf reads a stored Slot; the table's CHECK keeps the value valid.
func slotOf(s string) slot.Slot {
	sl, _ := slot.Parse(s)
	return sl
}

func notFound(err error) bool {
	var me *metadata.Error
	return errors.As(err, &me) && me.Code == metadata.CodeNotFound
}

// ErrNotFound is a Request that does not exist.
var ErrNotFound = errors.New("request not found")

// ErrNoRootFolder means no Root folder is configured for the Title's kind.
var ErrNoRootFolder = errors.New("no Root folder is configured")

// target is the Title a Request is about, existing or yet to add.
type target struct {
	existing *library.Detail
	movie    metadata.MovieDetails
	series   metadata.SeriesDetails
	tvdb     metadata.TVDBSeries
	rel      metadata.ReleaseDates
	seasons  map[int]bool
}

// name is the Title's name as far as Kestrel learnt it; "" when it did not.
func (t target) name() string {
	switch {
	case t.existing != nil:
		return t.existing.Title
	case t.movie.Title != "":
		return t.movie.Title
	}
	return t.series.Title
}

// Submit takes a Request on. A retry of a stored (source, source_request_id)
// returns the stored one. A Request Kestrel cannot serve is stored as rejected.
func (s *Service) Submit(ctx context.Context, in Input) (Result, error) {
	q := db.New(s.d.Store.Read())
	var prior *db.Request
	if row, err := q.GetRequestBySource(ctx, db.GetRequestBySourceParams{Source: in.Source, SourceRequestID: in.SourceRequestID}); err == nil {
		if row.Outcome != string(Rejected) {
			r, err := s.view(ctx, row)
			return Result{Request: r}, err
		}
		// A rejection may have a cause that was fixed since (a Profile enabled,
		// a Title TheTVDB now has): evaluate it again, keeping the stored one
		// while it is still rejected.
		prior = &row
	} else if !errors.Is(err, sql.ErrNoRows) {
		return Result{}, err
	}

	all, err := s.d.Profiles.List(ctx)
	if err != nil {
		return Result{}, err
	}
	if err := s.fillSlots(ctx, &in); err != nil {
		return Result{}, err
	}
	if err := validate(in, all); err != nil {
		return Result{}, err
	}

	tgt, reason, err := s.resolveTitle(ctx, in)
	if err != nil {
		return Result{}, err
	}
	if reason != "" {
		return s.store(ctx, in, prior, tgt.name(), 0, nil, reason)
	}
	in.WatchAhead = in.WatchAhead && in.Kind == library.Series && in.Seasons == nil
	if in.WatchAhead {
		if in.Seasons = firstSeason(tgt.seasons); in.Seasons == nil {
			in.WatchAhead = false // nothing but specials: the whole Series
		}
	}
	if in.Seasons != nil {
		for _, n := range in.Seasons {
			if !tgt.seasons[n] {
				return Result{}, invalid("seasons", "not_found", fmt.Sprintf("The Series has no season %d", n))
			}
		}
	}

	region, _, err := s.d.Profiles.Region(ctx)
	if err != nil {
		return Result{}, err
	}
	kind := release.KindMovie
	if in.Kind == library.Series {
		kind = release.KindSeries
	}

	records, err := slots.New(s.d.Store).List(ctx)
	if err != nil {
		return Result{}, err
	}
	have := map[slot.Slot]bool{}
	used := map[string]bool{} // the Profiles the Title's Versions already use: one Profile per Version of a Title
	if tgt.existing != nil {
		for _, v := range tgt.existing.Versions {
			have[v.Slot] = true
			used[v.Profile] = true
		}
	}
	var specs []library.VersionSpec
	chosen := map[slot.Slot]string{}
	var kept []SlotInput
	var skipped error
	for i, sl := range in.Slots {
		if have[sl.Slot] {
			kept = append(kept, sl)
			continue // accepted unchanged
		}
		key := sl.Profile
		if key == "" {
			r, err := profiles.Resolve(all, kind, slotRecord(records, sl.Slot))
			if errors.Is(err, profiles.ErrNoEnabledProfile) {
				return s.store(ctx, in, prior, tgt.name(), 0, nil, NoEnabledProfile)
			}
			if err != nil {
				return Result{}, err
			}
			key = r.Key
		} else if p := profileByKey(all, key); !p.Enabled {
			return s.store(ctx, in, prior, tgt.name(), 0, nil, NoEnabledProfile)
		}
		if used[key] {
			taken := invalid(fmt.Sprintf("slots[%d].profile", i), "profile_taken", fmt.Sprintf("Another Version of the Title already uses the Profile %s: name a different Profile for this Slot", profileByKey(all, key).Name))
			if !sl.Filled {
				return Result{}, taken
			}
			// Slots sharing a default Profile is only a warning (ADR 0024): the first Slot in order gets it.
			slog.Info("request: leaving a Slot out, its default Profile is already used by another Version of the Title", "slot", sl.Slot, "profile", key, "source", in.Source, "source_request_id", in.SourceRequestID)
			skipped = taken
			continue
		}
		used[key] = true
		chosen[sl.Slot] = key
		specs = append(specs, library.VersionSpec{Slot: sl.Slot, Profile: key})
		kept = append(kept, sl)
	}
	if len(kept) == 0 && skipped != nil {
		return Result{}, skipped
	}
	in.Slots = kept

	titleID, searchDue, err := s.apply(ctx, in, tgt, specs, region)
	if err != nil {
		return Result{}, err
	}
	d, err := s.d.Library.Get(ctx, titleID, library.View{Country: region.Country, Now: s.d.Clock()})
	if err != nil {
		return Result{}, err
	}
	versionOf := map[slot.Slot]library.Version{}
	for _, v := range d.Versions {
		versionOf[v.Slot] = v
	}
	var slots []slotRow
	for _, sl := range in.Slots {
		v := versionOf[sl.Slot]
		slots = append(slots, slotRow{slot: sl.Slot, profile: v.Profile, versionID: v.ID})
	}
	res, err := s.store(ctx, in, prior, d.Title, titleID, slots, "")
	res.SearchDue = searchDue
	return res, err
}

// slotRecord is the stored Slot of an id; one that is not stored has no defaults.
func slotRecord(all []slot.Record, id slot.Slot) slot.Record {
	if i := slices.IndexFunc(all, func(r slot.Record) bool { return r.ID == id }); i >= 0 {
		return all[i]
	}
	return slot.Record{ID: id}
}

// fillSlots gives a Request that names no Slot every Slot that is on for new
// Titles (ADR 0024); Profile resolution then picks each one's default Profile.
// A Request that names Slots is left as it is.
func (s *Service) fillSlots(ctx context.Context, in *Input) error {
	if len(in.Slots) > 0 || s.d.Slots == nil {
		return nil
	}
	all, err := s.d.Slots.List(ctx)
	if err != nil {
		return err
	}
	for _, r := range all {
		if r.OnForNew {
			in.Slots = append(in.Slots, SlotInput{Slot: r.ID, Filled: true})
		}
	}
	return nil
}

func profileByKey(all []profiles.Profile, key string) profiles.Profile {
	for _, p := range all {
		if p.Key == key {
			return p
		}
	}
	return profiles.Profile{}
}

func validate(in Input, all []profiles.Profile) error {
	if in.Source == "" {
		return invalid("source", "required", "Say where the Request comes from")
	}
	if in.SourceRequestID == "" {
		return invalid("source_request_id", "required", "The source's own id for the Request is required")
	}
	if in.Kind != library.Movie && in.Kind != library.Series {
		return invalid("title.kind", "invalid", "A Title is a movie or a series")
	}
	if in.TMDBID == 0 && in.TVDBID == 0 {
		return invalid("title", "required", "Name the Title by its tmdb_id or tvdb_id")
	}
	if len(in.Slots) == 0 {
		return invalid("slots", "required", "Name at least one Slot")
	}
	seen := map[slot.Slot]bool{}
	named := map[string]bool{}
	for i, sl := range in.Slots {
		field := fmt.Sprintf("slots[%d]", i)
		if seen[sl.Slot] {
			return invalid(field+".slot", "duplicate", "A Slot holds one Version")
		}
		seen[sl.Slot] = true
		if sl.Profile == "" {
			continue
		}
		// A disabled Profile is a valid name; Submit rejects the Request for it (NoEnabledProfile).
		if _, err := profiles.Pick(all, sl.Profile); errors.Is(err, profiles.ErrNoSuchProfile) {
			return invalid(field+".profile", "not_found", "No such Profile")
		}
		kind := release.KindMovie
		if in.Kind == library.Series {
			kind = release.KindSeries
		}
		if p := profileByKey(all, sl.Profile); p.Key != "" && !p.AppliesTo(kind) {
			return invalid(field+".profile", "profile_kind", fmt.Sprintf("The Profile %s does not apply to a %s: its TRaSH profile covers the other kind only", p.Name, in.Kind))
		}
		if named[sl.Profile] {
			return invalid(field+".profile", "profile_taken", "A Title's Versions use different Profiles: two Slots name the same one")
		}
		named[sl.Profile] = true
	}
	if in.Seasons != nil {
		if in.Kind != library.Series {
			return invalid("seasons", "not_a_series", "Only a Series has seasons")
		}
		for _, n := range in.Seasons {
			if n < 0 {
				return invalid("seasons", "invalid", "Seasons are numbered from 0")
			}
		}
	}
	return nil
}

// resolveTitle finds the Title in the Library or fetches it. A reason means
// Kestrel cannot serve the Request.
func (s *Service) resolveTitle(ctx context.Context, in Input) (target, Reason, error) {
	var t target
	view := library.View{Now: s.d.Clock()}
	region, _, err := s.d.Profiles.Region(ctx)
	if err != nil {
		return t, "", err
	}
	view.Country = region.Country
	id, ok, err := s.d.Library.Find(ctx, in.Kind, in.TMDBID, in.TVDBID)
	if err != nil {
		return t, "", err
	}
	if ok {
		d, err := s.d.Library.Get(ctx, id, view)
		if err != nil {
			return t, "", err
		}
		t.existing, t.rel, t.seasons = &d, d.ReleaseDates, map[int]bool{}
		for _, se := range d.Seasons {
			t.seasons[se.Number] = true
		}
		return t, "", nil
	}
	if in.TMDBID == 0 {
		return t, UnknownTitle, nil
	}
	if in.Kind == library.Movie {
		m, err := s.d.Meta.Movie(ctx, in.TMDBID)
		if notFound(err) {
			return t, UnknownTitle, nil
		}
		if err != nil {
			return t, "", err
		}
		t.movie, t.rel = m, m.ReleaseDates
		return t, "", nil
	}
	sd, err := s.d.Meta.Series(ctx, in.TMDBID)
	if notFound(err) {
		return t, UnknownTitle, nil
	}
	if err != nil {
		return t, "", err
	}
	linked := sd // with the TheTVDB id the Request names when TMDB has none
	if linked.TVDBID == 0 {
		linked.TVDBID = in.TVDBID
	}
	tvdbID, err := metadata.TVDBIDOf(ctx, s.d.TVDB, linked)
	if err != nil {
		return t, "", err
	}
	t.series = sd // named even when rejected
	if tvdbID == 0 {
		return t, NotOnTVDB, nil
	}
	tv, err := metadata.SeriesIn(ctx, s.d.TVDB, tvdbID, string(region.Primary))
	if notFound(err) {
		return t, NotOnTVDB, nil
	}
	if err != nil {
		return t, "", err
	}
	t.series, t.tvdb, t.rel, t.seasons = sd, tv, sd.Ratings, map[int]bool{}
	for _, e := range tv.Episodes {
		t.seasons[e.Season] = true
	}
	return t, "", nil
}

// apply adds the Title or its missing Versions and sets the season monitoring.
// A new Title goes in the kind's first root folder.
func (s *Service) apply(ctx context.Context, in Input, t target, specs []library.VersionSpec, region profiles.Region) (titleID int64, searchDue bool, err error) {
	lib := s.d.Library
	// The Library's entries for what the Request adds and monitors name the Request, not whoever sent it.
	ctx = history.WithTrigger(ctx, history.Job(history.TriggerRequest, SourceName(in.Source)))
	titleID = 0
	if t.existing != nil {
		titleID = t.existing.ID
	} else {
		roots, _, err := s.d.RootFolders.Get(ctx)
		if err != nil {
			return 0, false, err
		}
		root, err := roots.Pick(rootfolders.Kind(in.Kind), in.RootFolder)
		if errors.Is(err, rootfolders.ErrNoneSet) {
			return 0, false, ErrNoRootFolder
		}
		if errors.Is(err, rootfolders.ErrNotConfigured) {
			return 0, false, &ValidationError{Field: "root_folder", Code: "not_found", Message: rootfolders.Kind(in.Kind).NotConfiguredMessage()}
		}
		if err != nil {
			return 0, false, err
		}
		if in.Kind == library.Movie {
			titleID, err = lib.AddMovie(ctx, library.AddMovie{Details: t.movie, PrimaryLanguage: string(region.Primary), Versions: specs, RootFolder: root})
		} else {
			mode := library.MonitorAll
			if in.Seasons != nil {
				mode = library.MonitorNone
			}
			titleID, err = lib.AddSeries(ctx, library.AddSeries{TMDB: t.series, TVDB: t.tvdb, PrimaryLanguage: string(region.Primary), Monitor: mode, Versions: specs, RootFolder: root})
		}
		var exists *library.ExistsError
		if errors.As(err, &exists) { // a concurrent add won the race
			d, gerr := lib.Get(ctx, exists.ID, library.View{Country: region.Country, Now: s.d.Clock()})
			if gerr != nil {
				return 0, false, gerr
			}
			t.existing, titleID = &d, d.ID
			have := map[slot.Slot]bool{}
			for _, v := range d.Versions {
				have[v.Slot] = true
			}
			var left []library.VersionSpec
			for _, sp := range specs {
				if !have[sp.Slot] {
					left = append(left, sp)
				}
			}
			specs, err = left, nil
		} else if err != nil {
			return 0, false, err
		} else {
			searchDue = true
			specs = nil
		}
	}
	for _, sp := range specs {
		if _, err := lib.AddVersion(ctx, titleID, sp); err != nil && !errors.Is(err, library.ErrSlotTaken) {
			return 0, false, err
		} else if err == nil {
			searchDue = true
		}
	}
	if in.Kind != library.Series {
		return titleID, searchDue, nil
	}

	// Seasons: a Request only ever adds monitoring.
	var added []int
	if t.existing != nil {
		switch {
		case in.Seasons == nil:
			if t.existing.SeriesMonitor != library.MonitorAll {
				if err := lib.SetSeriesMonitor(ctx, titleID, library.MonitorAll); err != nil {
					return 0, false, err
				}
			}
			for _, se := range t.existing.Seasons {
				if !se.Monitored && se.Number != 0 {
					added = append(added, se.Number)
				}
			}
		default:
			for _, se := range t.existing.Seasons {
				if slices.Contains(in.Seasons, se.Number) && !se.Monitored {
					if err := lib.SetSeasonMonitored(ctx, titleID, se.Number, true); err != nil {
						return 0, false, err
					}
					added = append(added, se.Number)
				}
			}
		}
	} else if in.Seasons != nil {
		for _, n := range in.Seasons {
			if err := lib.SetSeasonMonitored(ctx, titleID, n, true); err != nil {
				return 0, false, err
			}
		}
	}
	if len(added) > 0 && t.existing != nil {
		for _, v := range t.existing.Versions {
			if err := lib.RequestSeasonSearch(ctx, v.ID, added); err != nil {
				return 0, false, err
			}
		}
		searchDue = true
	}
	return titleID, searchDue, nil
}

type slotRow struct {
	slot      slot.Slot
	profile   string
	versionID int64
}

// store writes the Request and returns its current view. A retry racing this
// one wins on the unique key and its stored Request is returned instead. prior
// is the stored rejection this one re-evaluates: it stands while the Request is
// rejected again, and gives way to an accepted one.
func (s *Service) store(ctx context.Context, in Input, prior *db.Request, name string, titleID int64, slots []slotRow, reason Reason) (Result, error) {
	accepted := reason == ""
	if prior != nil && !accepted {
		r, err := s.view(ctx, *prior)
		return Result{Request: r}, err
	}
	if !accepted {
		for _, sl := range in.Slots {
			slots = append(slots, slotRow{slot: sl.Slot, profile: sl.Profile})
		}
	}
	tx, err := s.d.Store.Write().BeginTx(ctx, nil)
	if err != nil {
		return Result{}, err
	}
	defer tx.Rollback()
	q := db.New(tx)
	if prior != nil {
		if err := q.DeleteRequest(ctx, prior.ID); err != nil {
			return Result{}, err
		}
	}
	outcome := string(Accepted)
	var rr sql.NullString
	if !accepted {
		outcome, rr = string(Rejected), sql.NullString{String: string(reason), Valid: true}
	}
	id, err := q.InsertRequest(ctx, db.InsertRequestParams{
		Source: in.Source, SourceRequestID: in.SourceRequestID, RequesterID: in.RequesterID, RequesterName: in.RequesterName,
		TitleID: sql.NullInt64{Int64: titleID, Valid: titleID != 0}, TitleName: name, Outcome: outcome, RejectReason: rr, CreatedAt: ts(s.d.Clock()),
		LastAskedAt: sql.NullString{String: ts(s.d.Clock()), Valid: true}, // a new Request is the source asking
	})
	if err != nil {
		tx.Rollback()
		if row, gerr := db.New(s.d.Store.Read()).GetRequestBySource(ctx, db.GetRequestBySourceParams{Source: in.Source, SourceRequestID: in.SourceRequestID}); gerr == nil {
			r, verr := s.view(ctx, row)
			return Result{Request: r}, verr
		}
		return Result{}, err
	}
	for _, sl := range slots {
		if err := q.InsertRequestSlot(ctx, db.InsertRequestSlotParams{
			RequestID: id, Slot: sl.slot.Key(), ProfileKey: sql.NullString{String: sl.profile, Valid: sl.profile != ""},
			VersionID: sql.NullInt64{Int64: sl.versionID, Valid: sl.versionID != 0},
		}); err != nil {
			return Result{}, err
		}
	}
	for _, n := range in.Seasons {
		if err := q.InsertRequestSeason(ctx, db.InsertRequestSeasonParams{RequestID: id, Season: int64(n)}); err != nil {
			return Result{}, err
		}
	}
	if in.WatchAhead && accepted {
		if err := q.MarkWatchAhead(ctx, id); err != nil {
			return Result{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Result{}, err
	}
	r, err := s.Get(ctx, id)
	return Result{Request: r, Created: true}, err
}

// Get returns one Request with its current status.
func (s *Service) Get(ctx context.Context, id int64) (Request, error) {
	row, err := db.New(s.d.Store.Read()).GetRequest(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return Request{}, ErrNotFound
	}
	if err != nil {
		return Request{}, err
	}
	return s.view(ctx, row)
}

// State is where a whole Request stands, derived from its Slots on every read.
type State string

// Every Request is in exactly one State.
const (
	// StateOpen is an accepted Request with a Slot still queued or downloading.
	StateOpen State = "open"
	// StateCompleted is an accepted Request with nothing on its way any more:
	// each Slot is completed, or its Version was removed since.
	StateCompleted State = "completed"
	// StateRejected is a rejected Request.
	StateRejected State = "rejected"
)

// State is the Request's State.
func (r Request) State() State {
	if r.Outcome == Rejected {
		return StateRejected
	}
	for _, sl := range r.Slots {
		if sl.Status == Queued || sl.Status == Downloading {
			return StateOpen
		}
	}
	return StateCompleted
}

// Filter narrows List. A Request matches any one value of a list, and every
// list given.
type Filter struct {
	Sources  []string
	TitleID  int64
	Outcomes []Outcome
	// Requesters match a requester's id, or name ignoring case.
	Requesters []string
	// RequesterIDs match a requester's id exactly, and nothing else: a
	// Requester's own Requests, which another account's name must not reach.
	RequesterIDs []string
	States       []State
	// IDs, when set, are the only Requests returned (a bulk read).
	IDs []int64
	// Before is a keyset cursor: only Requests with a smaller id.
	Before int64
	// Limit caps the Requests returned; 0 returns all.
	Limit int
}

// derived reports whether matching needs each Request's derived State: the
// database cannot tell open from completed.
func (f Filter) derived() bool {
	return slices.Contains(f.States, StateOpen) || slices.Contains(f.States, StateCompleted)
}

// params is the query for f; false when nothing can match.
func (f Filter) params() (db.ListRequestsParams, bool) {
	outcomes := f.Outcomes
	if len(f.States) > 0 {
		var allowed []Outcome
		if slices.Contains(f.States, StateRejected) {
			allowed = append(allowed, Rejected)
		}
		if f.derived() {
			allowed = append(allowed, Accepted)
		}
		if len(outcomes) > 0 {
			allowed = slices.DeleteFunc(allowed, func(o Outcome) bool { return !slices.Contains(outcomes, o) })
		}
		if len(allowed) == 0 {
			return db.ListRequestsParams{}, false
		}
		outcomes = allowed
	}
	return db.ListRequestsParams{Sources: jsonList(f.Sources), TitleID: f.TitleID, Outcomes: jsonList(outcomes), Requesters: jsonList(f.Requesters), RequesterIds: jsonList(f.RequesterIDs)}, true
}

// jsonList is a list filter's query argument: a JSON array for json_each, or
// NULL (no filter) when the list is empty.
func jsonList[T any](v []T) any {
	if len(v) == 0 {
		return nil
	}
	b, _ := json.Marshal(v)
	return string(b)
}

// List returns Requests newest first.
func (s *Service) List(ctx context.Context, f Filter) ([]Request, error) {
	q := db.New(s.d.Store.Read())
	c := s.cache()
	out := []Request{}
	if len(f.IDs) > 0 {
		for _, id := range f.IDs {
			row, err := q.GetRequest(ctx, id)
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			if err != nil {
				return nil, err
			}
			r, err := s.viewWith(ctx, row, c)
			if err != nil {
				return nil, err
			}
			out = append(out, r)
		}
		return out, nil
	}
	p, ok := f.params()
	if !ok {
		return out, nil
	}
	p.Before = f.Before
	if p.Before == 0 {
		p.Before = 1 << 62
	}
	// A State filter reads on past the Requests it drops, a batch at a time.
	batch := f.Limit
	if f.derived() || batch <= 0 {
		batch = max(batch, 100)
	}
	p.Max = int64(batch)
	for {
		rows, err := q.ListRequests(ctx, p)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			r, err := s.viewWith(ctx, row, c)
			if err != nil {
				return nil, err
			}
			if len(f.States) > 0 && !slices.Contains(f.States, r.State()) {
				continue
			}
			if out = append(out, r); len(out) == f.Limit {
				return out, nil
			}
		}
		if len(rows) < batch {
			return out, nil
		}
		p.Before = rows[len(rows)-1].ID
	}
}

// Count is how many Requests match f, across every page.
func (s *Service) Count(ctx context.Context, f Filter) (int, error) {
	if f.derived() {
		f.Before, f.Limit = 0, 0
		all, err := s.List(ctx, f)
		return len(all), err
	}
	p, ok := f.params()
	if !ok {
		return 0, nil
	}
	n, err := db.New(s.d.Store.Read()).CountRequests(ctx, db.CountRequestsParams{Sources: p.Sources, TitleID: p.TitleID, Outcomes: p.Outcomes, Requesters: p.Requesters, RequesterIds: p.RequesterIds})
	return int(n), err
}

// Origin is who asked for a Title and from where.
type Origin struct {
	ID            int64
	Source        string
	RequesterName string
	CreatedAt     time.Time
}

// OriginsOf lists the accepted Requests that brought or touched a Title, oldest first.
func (s *Service) OriginsOf(ctx context.Context, titleID int64) ([]Origin, error) {
	rows, err := db.New(s.d.Store.Read()).ListRequestsByTitle(ctx, sql.NullInt64{Int64: titleID, Valid: true})
	if err != nil {
		return nil, err
	}
	out := make([]Origin, len(rows))
	for i, r := range rows {
		t, _ := time.Parse(time.RFC3339, r.CreatedAt)
		out[i] = Origin{ID: r.ID, Source: r.Source, RequesterName: r.RequesterName, CreatedAt: t}
	}
	return out, nil
}

// cache holds what one read of several Requests loads once.
type cache struct {
	active  []acquire.Active
	stalled []acquire.StalledImport
	loaded  bool
	details map[int64]*library.Detail
	eps     map[int64][]library.Episode
}

func (s *Service) cache() *cache {
	return &cache{details: map[int64]*library.Detail{}, eps: map[int64][]library.Episode{}}
}

// detail is the Library's Title, loaded once per read; nil when it is gone.
func (s *Service) detail(ctx context.Context, id int64, c *cache) (*library.Detail, error) {
	if d, ok := c.details[id]; ok {
		return d, nil
	}
	region, _, err := s.d.Profiles.Region(ctx)
	if err != nil {
		return nil, err
	}
	got, err := s.d.Library.Get(ctx, id, library.View{Country: region.Country, Now: s.d.Clock()})
	if errors.Is(err, library.ErrNotFound) {
		c.details[id] = nil
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c.details[id] = &got
	return &got, nil
}

func (s *Service) view(ctx context.Context, row db.Request) (Request, error) {
	return s.viewWith(ctx, row, s.cache())
}

func (s *Service) viewWith(ctx context.Context, row db.Request, c *cache) (Request, error) {
	q := db.New(s.d.Store.Read())
	created, _ := time.Parse(time.RFC3339, row.CreatedAt)
	r := Request{
		ID: row.ID, Source: row.Source, SourceRequestID: row.SourceRequestID, RequesterID: row.RequesterID, RequesterName: row.RequesterName,
		TitleID: row.TitleID.Int64, TitleName: row.TitleName, Outcome: Outcome(row.Outcome), Reason: Reason(row.RejectReason.String), CreatedAt: created,
	}
	if r.TitleID != 0 {
		d, err := s.detail(ctx, r.TitleID, c)
		if err != nil {
			return r, err
		}
		if d != nil {
			r.TitleName, r.HasPoster = d.Title, d.PosterPath != ""
		}
	}
	seasons, err := q.ListSeasonsOfRequest(ctx, row.ID)
	if err != nil {
		return r, err
	}
	for _, n := range seasons {
		r.Seasons = append(r.Seasons, int(n))
	}
	slots, err := q.ListSlotsOfRequest(ctx, row.ID)
	if err != nil {
		return r, err
	}
	for _, sl := range slots {
		st := SlotStatus{Slot: slotOf(sl.Slot), Profile: sl.ProfileKey.String, VersionID: sl.VersionID.Int64}
		if r.Outcome == Rejected {
			st.Status, st.Label = Failed, reasonLabel(r.Reason)
		} else if err := s.derive(ctx, &r, &st, sl.FilledAt.Valid, c); err != nil {
			return r, err
		}
		r.Slots = append(r.Slots, st)
	}
	return r, nil
}

func reasonLabel(r Reason) string {
	switch r {
	case NotOnTVDB:
		return "Not found on TheTVDB"
	case UnknownTitle:
		return "Unknown title"
	case NoEnabledProfile:
		return "No enabled Profile"
	}
	return "Rejected"
}

// derive sets a Slot's status from its Version, files and active Grabs.
func (s *Service) derive(ctx context.Context, r *Request, st *SlotStatus, wasFilled bool, c *cache) error {
	if st.VersionID == 0 || r.TitleID == 0 {
		st.VersionID = 0
		st.Status, st.Label = Failed, "Removed"
		return nil
	}
	d, err := s.detail(ctx, r.TitleID, c)
	if err != nil {
		return err
	}
	if d == nil {
		st.VersionID = 0
		st.Status, st.Label = Failed, "Removed"
		return nil
	}
	var v *library.Version
	for i := range d.Versions {
		if d.Versions[i].ID == st.VersionID {
			v = &d.Versions[i]
		}
	}
	if v == nil {
		st.VersionID = 0
		st.Status, st.Label = Failed, "Removed"
		return nil
	}
	st.Profile = v.Profile // the Version's own Profile, which a Request never changes

	// Completed is "filled with a fitting file at some point": a Wanted misfit
	// does not fill the Slot, and a later change does not reopen it.
	fits := v.File != nil && !v.File.Misfit
	if d.Kind == library.Series {
		eps, ok := c.eps[d.ID]
		if !ok {
			var err error
			eps, err = s.d.Library.Episodes(ctx, d.ID, library.View{Now: s.d.Clock()})
			if err != nil {
				return err
			}
			c.eps[d.ID] = eps
		}
		now := s.d.Clock()
		released, held := 0, 0
		for _, e := range eps {
			if len(r.Seasons) == 0 && e.Season == 0 || len(r.Seasons) > 0 && !slices.Contains(r.Seasons, e.Season) {
				continue
			}
			// The Library's released rule: aired, held, or for an undated episode a later one out.
			if e.Released == nil || e.Released.After(now) {
				continue
			}
			released++
			if cell := e.Cells[st.Slot]; cell != nil && cell.HasFile {
				held++
			}
		}
		fits = released > 0 && held == released
	}
	if fits && !wasFilled {
		err := db.New(s.d.Store.Write()).MarkSlotFilled(ctx, db.MarkSlotFilledParams{
			FilledAt: sql.NullString{String: ts(s.d.Clock()), Valid: true}, RequestID: r.ID, Slot: st.Slot.Key(),
		})
		if err != nil {
			return err
		}
	}
	if fits || wasFilled {
		st.Status, st.Label = Completed, "Completed"
		return nil
	}

	if !c.loaded {
		active, err := s.d.Grabs.Active(ctx)
		if err != nil {
			return err
		}
		stalled, err := s.d.Grabs.Stalled(ctx)
		if err != nil {
			return err
		}
		c.active, c.stalled, c.loaded = active, stalled, true
	}
	for _, a := range c.active {
		if a.VersionID == st.VersionID {
			st.Status, st.Label = Downloading, "Downloading"
			st.Download = &Download{Phase: string(a.Phase), BytesTotal: a.BytesTotal, BytesLeft: a.BytesLeft, ETA: a.ETA}
			st.Stalled = a.Stalled
			return nil
		}
	}
	st.Status, st.Label = Queued, "Searching"
	for _, g := range c.stalled {
		if g.VersionID == st.VersionID {
			st.Stalled = true
		}
	}
	if v.State == library.Unreleased {
		st.Label = "Not out yet"
	}
	return nil
}
