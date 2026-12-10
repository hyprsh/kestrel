// Package library owns the Titles Kestrel manages: their metadata, Versions
// (one per Slot, each under a Profile), files, and the search state that says
// when a Version is next searched. Movies are built; Series join with seasons
// and episodes in the schema already, so a Series Version is the same table row
// as a Movie Version and only its files and search_state rows differ.
//
// library is read and written through the Service. It calls `metadata` for
// types and the release-date fallback and never calls providers itself: the
// caller fetches and hands over the details.
package library

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/library/db"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/store"
)

// Kind is Movie or Series.
type Kind string

const (
	Movie  Kind = "movie"
	Series Kind = "series"
)

// PosterKind is the kind the poster cache files this Kind's posters under.
func (k Kind) PosterKind() metadata.Kind {
	if k == Series {
		return metadata.Series
	}
	return metadata.Movie
}

// State is what a Version looks like in the Library.
type State string

const (
	Wanted      State = "wanted"      // monitored, released, no file
	Filled      State = "filled"      // has a file
	Downloading State = "downloading" // a Grab is active (set once Grabs exist)
	Unmonitored State = "unmonitored"
	Unreleased  State = "unreleased"
)

// LongMissingAfter is how long a Version stays Wanted before it is Long Missing.
const LongMissingAfter = 90 * 24 * time.Hour

var (
	// ErrNotFound is returned for a Title that does not exist.
	ErrNotFound = errors.New("title not found")
	// ErrNoVersions rejects an add that names no Slot.
	ErrNoVersions = errors.New("a Title needs at least one Version")
	// ErrDuplicateSlot rejects an add that names a Slot twice.
	ErrDuplicateSlot = errors.New("a Slot holds one Version")
)

// ExistsError means the Title is already in the Library.
type ExistsError struct{ ID int64 }

func (e *ExistsError) Error() string { return fmt.Sprintf("already in the library as title %d", e.ID) }

// View is who is looking and when: the release-date country decides whether a
// Movie is released, Now is the clock.
type View struct {
	Country string
	Now     time.Time
}

// Filter narrows List. The zero Filter keeps everything.
type Filter struct {
	Kind Kind
	// Text matches titles and aliases, ignoring case.
	Text string
	// Wanted keeps the Titles with a Wanted Version; LongMissing those with a Long Missing one.
	Wanted, LongMissing bool
	// ByWantedSince puts the Titles Wanted longest first, those not Wanted last,
	// instead of the newest-added first order.
	ByWantedSince bool
}

// VersionSpec names a Slot and the Profile (by key) that fills it.
type VersionSpec struct {
	Slot    slot.Slot
	Profile string
}

// AddMovie is a Movie to add: the provider's details plus the household's choices.
type AddMovie struct {
	Details metadata.MovieDetails
	// PrimaryLanguage (ISO 639-1) picks the Primary-Language title.
	PrimaryLanguage string
	Versions        []VersionSpec
	RootFolder      string
	// Monitor is how the Movie is monitored: MonitorNone adds it unmonitored,
	// anything else (the zero value too) monitored.
	Monitor Monitor
}

// SlotState is one Slot of a listed Title.
type SlotState struct {
	VersionID   int64
	Profile     string
	State       State
	LongMissing bool
	// WantedSince is set while the Version is Wanted.
	WantedSince *time.Time
	// EpisodesHave and EpisodesAired count a Series Version's regular episodes
	// (Specials left out) that hold a file and that have aired; nil for a Movie.
	EpisodesHave, EpisodesAired *int
}

// Row is a compact Library row.
type Row struct {
	ID           int64
	Kind         Kind
	Title        string
	PrimaryTitle string
	Year         int // 0 when unknown
	// HasPoster is whether TMDB gave the Title a poster, so its poster can be served.
	HasPoster bool
	// Slots is keyed by slot.Slot and holds a Slot only where the Title has a Version; reads of the others give nil.
	Slots map[slot.Slot]*SlotState
	// WantedSince is the earliest Wanted-since of its Wanted Versions.
	WantedSince *time.Time
	AddedAt     time.Time
	// Size is the bytes the files of its Versions take on disk.
	Size int64
	// SearchedAt is when any of its Versions was last searched, for what it is
	// missing or for an Upgrade; nil when none has been.
	SearchedAt *time.Time
	// WantedEpisodes counts a Series' Wanted episodes; nil for a Movie.
	WantedEpisodes *WantedEpisodes
	// Monitored is a Movie's flag, or for a Series whether its mode is not none or any season is monitored.
	Monitored bool

	originalTitle string // for the filter's text
	lowerTitle    string
	lowerPrimary  string
	lowerOriginal string
}

// WantedEpisodes is how many of a Series' episodes are Wanted in any of its
// Versions (an episode Wanted in two Versions counts once), how many of them
// are Long Missing, and the seasons they are in, in order.
type WantedEpisodes struct {
	Wanted      int
	LongMissing int
	Seasons     []int
}

// File is the file a Version holds.
type File struct {
	ID          int64
	Path        string
	Size        int64
	ReleaseName string
	Score       *int
	// ParsedRelease and Probe are JSON snapshots written by Imports; "" when none.
	ParsedRelease string
	Probe         string
	ImportedAt    time.Time
	// Misfit says the file no longer fits its Version's Profile (a Profile
	// switch): the Version counts as Wanted and any fitting Release replaces it.
	Misfit bool
	// Original says the file has the Title's Original Language but no
	// Primary-Language audio under a Profile that offers such Releases (an
	// accepted Original Offer): it fills the Version, but any acceptable
	// Release replaces it whatever its Score.
	Original bool
	// Reported says an open Report names the file (see EpisodeCell.Reported):
	// it fills the Version, but any acceptable Release replaces it whatever
	// its Score or Cutoff. Set by Get only.
	Reported bool
	// GrabID is the Grab the file came from; 0 for an adopted file.
	GrabID int64
}

// Version is one Slot of a Title in detail.
type Version struct {
	ID          int64
	Slot        slot.Slot
	Profile     string
	State       State
	LongMissing bool
	WantedSince *time.Time
	File        *File // Movies; nil until an Import fills it
	AddedAt     time.Time
	Coverage    *Coverage // Series only
}

// Coverage is how far a Series Version is filled. Episodes counts the regular
// episodes (Specials left out) it holds a file for or Wants, Filled those it
// holds a file for, and Unmonitored the released regular episodes without a
// file that are not monitored. Wanted counts every episode it Wants, a
// monitored Special too, so a Version is Wanted exactly when Wanted is above
// zero; Episodes is Filled plus Wanted less the Wanted Specials. Downloading is
// the Wanted episodes a Grab in flight covers, Long Missing or not, and
// DownloadingLongMissing those of them that are also Long Missing. So Filled,
// Downloading, LongMissing less DownloadingLongMissing, the rest of Wanted and
// Unmonitored are disjoint and add up to the released regular episodes and the
// Wanted Specials.
type Coverage struct {
	Episodes               int
	Filled                 int
	Wanted                 int
	LongMissing            int
	Unmonitored            int
	Downloading            int
	DownloadingLongMissing int
	Size                   int64 // bytes of all the Version's files
}

// coverageOf counts one Series Version's Units at now; size is the bytes of its files.
func coverageOf(units []Unit, size int64, now time.Time) *Coverage {
	c := &Coverage{Size: size}
	for _, u := range units {
		st, _ := StateAt(u, now)
		switch st {
		case Filled:
			if !u.Special {
				c.Filled++
				c.Episodes++
			}
		case Wanted:
			c.Wanted++
			if !u.Special {
				c.Episodes++
			}
			long := IsLongMissing(u, now)
			if long {
				c.LongMissing++
			}
			if u.Grabbing {
				c.Downloading++
				if long {
					c.DownloadingLongMissing++
				}
			}
		case Unmonitored:
			if !u.Special && u.Released != nil && !u.Released.After(now) {
				c.Unmonitored++
			}
		}
	}
	return c
}

// episodeTotals counts one Series Version's regular episodes at now, Specials
// left out: those that hold a file and those that have aired (or hold a file).
func episodeTotals(units []Unit, now time.Time) (have, aired int) {
	for _, u := range units {
		if u.Special {
			continue
		}
		if u.HasFile {
			have++
		}
		if u.HasFile || (u.Released != nil && !u.Released.After(now)) {
			aired++
		}
	}
	return have, aired
}

// Alias is an alternative title or translation.
type Alias struct {
	Title    string
	Country  string
	Language string
}

// Detail is a Title with everything the detail pane shows.
type Detail struct {
	ID               int64
	Kind             Kind
	TMDBID           int // 0 when unknown
	TVDBID           int
	IMDbID           string
	Title            string
	OriginalTitle    string
	PrimaryTitle     string
	Year             int
	OriginalLanguage string
	Overview         string
	Runtime          int
	PosterPath       string
	Monitored        bool
	MetadataFrozen   bool
	RootFolder       string
	Folder           string
	AddedAt          time.Time
	RefreshedAt      time.Time
	// SeriesStatus is TheTVDB's status of a Series ("continuing", "ended", "upcoming") as of the
	// last refresh; "" for a Movie and until a refresh has read it.
	SeriesStatus  string
	Rating        metadata.AudienceRating // TMDB's audience rating, as of the last refresh
	ReleaseDates  metadata.ReleaseDates
	ReleaseSeenAt *time.Time // when a Release for a Movie was first seen; nil if never
	Aliases       []Alias
	Versions      []Version // in Slot order
	// SeriesMonitor and Seasons are set for a Series.
	SeriesMonitor Monitor
	MonitorOpts   MonitorOptions
	Seasons       []Season
}

// Service reads and writes the Library.
type Service struct {
	st    *store.Store
	clock func() time.Time
	// country is the household's release-date country; see WithCountry.
	country func(context.Context) string
	// listed is the last full list; see List.
	listed listCache
	// aliases caches title_aliases for text search, keyed by table generation.
	aliases aliasCache
	// sweep caches whole-library DueMissing and per-Title NextSearches by table generation.
	sweep sweepCache
	// history is the Log changes are written to; see WithHistory.
	history *history.Service
}

type aliasEntry struct {
	titleID int64
	lower   string
}

type aliasCache struct {
	mu      sync.Mutex
	version uint64
	valid   bool
	entries []aliasEntry
}

// listCache keeps the Library list as built for one state of the tables it reads, moment and country.
type listCache struct {
	mu      sync.Mutex
	version uint64 // store.Generation of listTables when the rows were built
	builds  int
	built   time.Time // the view's Now the rows were built for
	country string
	rows    []Row
	valid   bool
}

// New returns a Service. clock is the time source (time.Now in production).
func New(st *store.Store, clock func() time.Time) *Service {
	if clock == nil {
		clock = time.Now
	}
	return &Service{st: st, clock: clock}
}

func ts(t time.Time) string { return t.UTC().Format(time.RFC3339) }

func parse2Digits(s string, i int) (int, bool) {
	a, b := s[i]-'0', s[i+1]-'0'
	if a > 9 || b > 9 {
		return 0, false
	}
	return int(a)*10 + int(b), true
}

func parse4Digits(s string, i int) (int, bool) {
	hi, ok1 := parse2Digits(s, i)
	lo, ok2 := parse2Digits(s, i+2)
	if !ok1 || !ok2 {
		return 0, false
	}
	return hi*100 + lo, true
}

func parseTime(s string) time.Time {
	// Fast path for standard UTC RFC3339: "2006-01-02T15:04:05Z"
	if len(s) == 20 && s[4] == '-' && s[7] == '-' && s[10] == 'T' && s[13] == ':' && s[16] == ':' && s[19] == 'Z' {
		y, ok1 := parse4Digits(s, 0)
		mo, ok2 := parse2Digits(s, 5)
		d, ok3 := parse2Digits(s, 8)
		h, ok4 := parse2Digits(s, 11)
		mi, ok5 := parse2Digits(s, 14)
		sc, ok6 := parse2Digits(s, 17)
		if ok1 && ok2 && ok3 && ok4 && ok5 && ok6 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && sc <= 59 {
			return time.Date(y, time.Month(mo), d, h, mi, sc, 0, time.UTC)
		}
	}
	t, _ := time.Parse(time.RFC3339, s)
	return t
}

// slotOf reads a stored Slot; the table's foreign key keeps the value one of the Slots.
func slotOf(name string) slot.Slot {
	s, _ := slot.Parse(name)
	return s
}

func nullInt(n int) sql.NullInt64 { return sql.NullInt64{Int64: int64(n), Valid: n != 0} }

func nullStr(s string) sql.NullString { return sql.NullString{String: s, Valid: s != ""} }

// AddMovie adds a Movie with its Versions in one transaction and returns its
// id. Each Version starts Wanted: its search_state row is due now. A Movie
// already in the Library is an *ExistsError.
func (s *Service) AddMovie(ctx context.Context, a AddMovie) (int64, error) {
	if len(a.Versions) == 0 {
		return 0, ErrNoVersions
	}
	seen := map[slot.Slot]bool{}
	for _, v := range a.Versions {
		if seen[v.Slot] {
			return 0, ErrDuplicateSlot
		}
		seen[v.Slot] = true
	}
	d := a.Details
	primary := d.TitleIn(a.PrimaryLanguage)
	if primary == "" {
		primary = d.Title
	}
	now := ts(s.clock())

	tx, err := s.st.Write().BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	q := db.New(tx)

	if existingID, err := q.FindTitleByKindTMDB(ctx, db.FindTitleByKindTMDBParams{Kind: string(Movie), TmdbID: nullInt(d.TMDBID)}); err == nil {
		return 0, &ExistsError{ID: existingID}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	id, err := insertMovie(ctx, q, a, primary, now)
	if err != nil {
		return 0, err
	}
	for _, v := range a.Versions {
		vid, err := q.InsertVersion(ctx, db.InsertVersionParams{TitleID: id, Slot: v.Slot.Key(), ProfileKey: v.Profile, AddedAt: now})
		if err != nil {
			return 0, fmt.Errorf("library: add the %s Version under %q: %w", v.Slot, v.Profile, err)
		}
		// Due now: the first sweep after the add searches it.
		if err := q.InsertSearchState(ctx, db.InsertSearchStateParams{
			VersionID: vid, NextMissingAt: sql.NullString{String: now, Valid: true}, NextUpgradeAt: sql.NullString{String: now, Valid: true}, Fresh: 1,
		}); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	s.recordTitleAdded(ctx, id, Movie, d.Title, len(a.Versions))
	return id, nil
}

// insertMovie writes a Movie's Title row with its aliases, translations and
// release dates, and returns its id. Versions are the caller's.
func insertMovie(ctx context.Context, q *db.Queries, a AddMovie, primary, now string) (int64, error) {
	d := a.Details
	voteAverage, voteCount := ratingColumns(d.Rating)
	id, err := q.InsertTitle(ctx, db.InsertTitleParams{
		Kind: string(Movie), TmdbID: nullInt(d.TMDBID), ImdbID: nullStr(d.IMDbID),
		Title: d.Title, OriginalTitle: d.OriginalTitle, PrimaryTitle: primary,
		Year: nullInt(d.Year), OriginalLanguage: d.OriginalLanguage, Overview: d.Overview,
		Runtime: nullInt(d.Runtime), PosterPath: nullStr(d.PosterPath), Monitored: boolInt(a.Monitor != MonitorNone),
		RootFolder: a.RootFolder, AddedAt: now, RefreshedAt: now,
		TmdbVoteAverage: voteAverage, TmdbVoteCount: voteCount,
	})
	if err != nil {
		return 0, err
	}
	for _, al := range d.Aliases {
		if err := q.InsertAlias(ctx, db.InsertAliasParams{TitleID: id, Alias: al.Title, Country: al.Country}); err != nil {
			return 0, err
		}
	}
	for _, tr := range d.Translations {
		if tr.Title == "" {
			continue
		}
		if err := q.InsertAlias(ctx, db.InsertAliasParams{TitleID: id, Alias: tr.Title, Country: tr.Country, Language: tr.Language}); err != nil {
			return 0, err
		}
	}
	for _, r := range d.ReleaseDates {
		if err := q.InsertReleaseDate(ctx, db.InsertReleaseDateParams{
			TitleID: id, Country: r.Country, Type: int64(r.Type), Date: ts(r.Date), Certification: r.Certification,
		}); err != nil {
			return 0, err
		}
	}
	return id, nil
}

// InLibrary maps the TMDB ids that are already Titles of kind to their Title ids.
func (s *Service) InLibrary(ctx context.Context, kind Kind, tmdbIDs []int) (map[int]int64, error) {
	out := map[int]int64{}
	if len(tmdbIDs) == 0 {
		return out, nil
	}
	ids := make([]sql.NullInt64, len(tmdbIDs))
	for i, id := range tmdbIDs {
		ids[i] = sql.NullInt64{Int64: int64(id), Valid: true}
	}
	rows, err := db.New(s.st.Read()).FindTitlesByKindTMDBs(ctx, db.FindTitlesByKindTMDBsParams{Kind: string(kind), TmdbIds: ids})
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[int(r.TmdbID.Int64)] = r.ID
	}
	return out, nil
}

// releaseDates groups stored release dates by Title.
func releaseDatesOf(rows []db.TitleReleaseDate) metadata.ReleaseDates {
	var out metadata.ReleaseDates
	for _, r := range rows {
		out = append(out, metadata.ReleaseDate{Country: r.Country, Type: metadata.ReleaseType(r.Type), Date: parseTime(r.Date), Certification: r.Certification})
	}
	return out
}

// stateOf is a Movie Version's state. wantedSince is set when it is Wanted.
func stateOf(monitored, hasFile bool, rel metadata.ReleaseDates, seen sql.NullString, addedAt time.Time, v View) (State, *time.Time, bool) {
	u := Unit{Monitored: monitored, HasFile: hasFile, AddedAt: addedAt, Released: movieReleased(rel, v.Country, seen)}
	st, since := StateAt(u, v.Now)
	return st, since, IsLongMissing(u, v.Now)
}

// listFreshness is how long a built list serves a later view: states move with the clock (a release date comes, a Title
// turns Long Missing) by days, so a minute of lag is not seen.
const listFreshness = time.Minute

// listTables are the tables buildList reads, so the only ones whose commits drop the kept list. A test holds this to the
// queries buildList runs: add a table here when a query starts reading it.
var listTables = []string{"titles", "episodes", "versions", "files", "title_release_dates", "file_episodes", "file_misfits", "search_state", "seasons"}

func (s *Service) listAliasesCached(ctx context.Context) ([]aliasEntry, error) {
	version, err := s.st.Generation(ctx, "title_aliases")
	if err != nil {
		return nil, err
	}
	c := &s.aliases
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.valid && c.version == version {
		return c.entries, nil
	}
	rows, err := db.New(s.st.Read()).ListAliasesForSearch(ctx)
	if err != nil {
		return nil, err
	}
	entries := make([]aliasEntry, len(rows))
	for i, a := range rows {
		entries[i] = aliasEntry{titleID: a.TitleID, lower: strings.ToLower(a.Alias)}
	}
	c.version, c.entries, c.valid = version, entries, true
	return entries, nil
}

// List returns the Library's Titles, newest first, as compact rows. Building every row reads the Library's tables, which
// costs most of a second at thousands of Titles, so the unfiltered list is kept until something is committed to one of
// the tables it reads or a minute passes; the filter then runs over the kept rows, which callers must not change.
func (s *Service) List(ctx context.Context, view View, f Filter) ([]Row, error) {
	all, err := s.listAll(ctx, view)
	if err != nil {
		return nil, err
	}
	if f == (Filter{}) {
		return all, nil
	}
	var aliasMatch map[int64]bool
	text := strings.ToLower(f.Text)
	if f.Text != "" {
		aliases, err := s.listAliasesCached(ctx)
		if err != nil {
			return nil, err
		}
		if len(aliases) > 0 {
			aliasMatch = map[int64]bool{}
			for _, a := range aliases {
				if strings.Contains(a.lower, text) {
					aliasMatch[a.titleID] = true
				}
			}
		}
	}
	out := make([]Row, 0, len(all))
	for _, row := range all {
		if f.Kind != "" && row.Kind != f.Kind {
			continue
		}
		if f.Text != "" && !aliasMatch[row.ID] &&
			!strings.Contains(row.lowerTitle, text) && !strings.Contains(row.lowerPrimary, text) &&
			!strings.Contains(row.lowerOriginal, text) {
			continue
		}
		if f.Wanted {
			has := false
			for _, sl := range row.Slots {
				if sl != nil && sl.State == Wanted {
					has = true
					break
				}
			}
			if !has {
				continue
			}
		}
		if f.LongMissing {
			has := false
			for _, sl := range row.Slots {
				if sl != nil && sl.LongMissing {
					has = true
					break
				}
			}
			if !has {
				continue
			}
		}
		out = append(out, row)
	}
	if f.ByWantedSince {
		sort.SliceStable(out, func(i, j int) bool {
			a, b := out[i].WantedSince, out[j].WantedSince
			switch {
			case a == nil || b == nil:
				return a != nil && b == nil
			}
			return a.Before(*b)
		})
	}
	return out, nil
}

// listAll is the whole Library's rows, from the cache while it is good.
func (s *Service) listAll(ctx context.Context, view View) ([]Row, error) {
	version, err := s.st.Generation(ctx, listTables...)
	if err != nil {
		return nil, err
	}
	c := &s.listed
	c.mu.Lock()
	defer c.mu.Unlock() // one build at a time: a second caller waits for it and then reads it
	if age := view.Now.Sub(c.built); c.valid && c.version == version && c.country == view.Country && age >= 0 && age < listFreshness {
		return c.rows, nil
	}
	rows, err := s.buildList(ctx, view, s.st.Read())
	if err != nil {
		return nil, err
	}
	c.builds++
	// The version read before the build: a commit during it makes the next call build again.
	c.version, c.built, c.country, c.rows, c.valid = version, view.Now, view.Country, rows, true
	return rows, nil
}

// buildList reads the tables and makes every Title's row.
func (s *Service) buildList(ctx context.Context, view View, conn db.DBTX) ([]Row, error) {
	q := db.New(conn)
	titleRows, err := q.ListTitlesForList(ctx)
	if err != nil {
		return nil, err
	}
	titles := make([]db.Title, len(titleRows))
	for i, t := range titleRows {
		titles[i] = db.Title(t)
	}
	versions, err := q.ListVersions(ctx)
	if err != nil {
		return nil, err
	}
	sizes, err := q.ListFileSizes(ctx)
	if err != nil {
		return nil, err
	}
	dates, err := q.ListAllReleaseDates(ctx)
	if err != nil {
		return nil, err
	}
	seasonTitles, err := q.ListTitlesWithMonitoredSeason(ctx)
	if err != nil {
		return nil, err
	}
	monitoredSeason := map[int64]bool{}
	for _, id := range seasonTitles {
		monitoredSeason[id] = true
	}
	episodeRows, err := q.ListEpisodesForList(ctx)
	if err != nil {
		return nil, err
	}
	fileEps, err := q.ListFileEpisodes(ctx)
	if err != nil {
		return nil, err
	}
	epsOf := map[int64][]db.Episode{}
	for _, e := range episodeRows {
		epsOf[e.TitleID] = append(epsOf[e.TitleID], db.Episode(e))
	}
	var fe []fileEp
	for _, r := range fileEps {
		fe = append(fe, fileEp{r.VersionID, r.EpisodeID, r.Score})
	}
	heldBy := heldOf(fe)
	firstFiled, err := q.ListFirstFiled(ctx)
	if err != nil {
		return nil, err
	}
	filed := filedOf(firstFiled)
	misfits, err := misfitSet(ctx, q)
	if err != nil {
		return nil, err
	}
	searchStates, err := q.ListSearchStates(ctx)
	if err != nil {
		return nil, err
	}
	searchedAt := map[int64]time.Time{} // by Version
	for _, st := range searchStates {
		for _, at := range []sql.NullString{st.LastMissingAt, st.LastUpgradeAt} {
			if t := optTime(at); t != nil && t.After(searchedAt[st.VersionID]) {
				searchedAt[st.VersionID] = *t
			}
		}
	}
	hasFile := map[int64]bool{}
	versionSize := map[int64]int64{}
	for _, fl := range sizes {
		hasFile[fl.VersionID] = hasFile[fl.VersionID] || !misfits[fl.ID]
		versionSize[fl.VersionID] += fl.Size
	}
	byTitle := map[int64][]db.Version{}
	for _, v := range versions {
		byTitle[v.TitleID] = append(byTitle[v.TitleID], v)
	}
	datesOf := map[int64][]db.TitleReleaseDate{}
	for _, d := range dates {
		datesOf[d.TitleID] = append(datesOf[d.TitleID], d)
	}
	var out []Row
	for _, t := range titles {
		rel := releaseDatesOf(datesOf[t.ID])
		row := Row{
			ID: t.ID, Kind: Kind(t.Kind), Title: t.Title, PrimaryTitle: t.PrimaryTitle, Year: int(t.Year.Int64),
			HasPoster: t.PosterPath.String != "", AddedAt: parseTime(t.AddedAt),
			Monitored: titleMonitored(t, monitoredSeason[t.ID], epsOf[t.ID]), originalTitle: t.OriginalTitle,
			lowerTitle: strings.ToLower(t.Title), lowerPrimary: strings.ToLower(t.PrimaryTitle), lowerOriginal: strings.ToLower(t.OriginalTitle),
		}
		var released map[int64]*time.Time
		var wantedEps map[int64]bool // Wanted episodes, true when Long Missing in any Version
		if row.Kind == Series {
			released = releasedOf(epsOf[t.ID], filed, airClockOf(t))
			wantedEps = map[int64]bool{}
		}
		for _, v := range byTitle[t.ID] {
			row.Size += versionSize[v.ID]
			if at, ok := searchedAt[v.ID]; ok && (row.SearchedAt == nil || at.After(*row.SearchedAt)) {
				row.SearchedAt = &at
			}
			var st State
			var since *time.Time
			var long bool
			var have, aired *int
			if row.Kind == Series {
				units := unitsOf(epsOf[t.ID], released, heldBy[v.ID], parseTime(v.AddedAt))
				st, since = SeriesState(units, view.Now)
				long = anyLongMissing(units, view.Now)
				h, a := episodeTotals(units, view.Now)
				have, aired = &h, &a
				countWanted(wantedEps, epsOf[t.ID], units, view.Now)
			} else {
				st, since, long = stateOf(t.Monitored == 1, hasFile[v.ID], rel, t.ReleaseSeenAt, parseTime(v.AddedAt), view)
			}
			state := &SlotState{VersionID: v.ID, Profile: v.ProfileKey, State: st, LongMissing: long, WantedSince: since, EpisodesHave: have, EpisodesAired: aired}
			if row.Slots == nil {
				row.Slots = map[slot.Slot]*SlotState{}
			}
			row.Slots[slotOf(v.Slot)] = state
			if since != nil && (row.WantedSince == nil || since.Before(*row.WantedSince)) {
				row.WantedSince = since
			}
		}
		if row.Kind == Series {
			row.WantedEpisodes = wantedEpisodesOf(wantedEps, epsOf[t.ID])
		}
		out = append(out, row)
	}
	return out, nil
}

// countWanted marks the episodes one Version of a Series wants in wanted, true
// once Long Missing in it. units are eps' units for that Version, in order.
func countWanted(wanted map[int64]bool, eps []db.Episode, units []Unit, now time.Time) {
	for i, u := range units {
		if st, _ := StateAt(u, now); st == Wanted {
			wanted[eps[i].ID] = wanted[eps[i].ID] || IsLongMissing(u, now)
		}
	}
}

// wantedEpisodesOf counts the episodes countWanted marked and lists their seasons.
func wantedEpisodesOf(wanted map[int64]bool, eps []db.Episode) *WantedEpisodes {
	out := &WantedEpisodes{Seasons: []int{}}
	for _, e := range eps { // in season order
		long, ok := wanted[e.ID]
		if !ok {
			continue
		}
		out.Wanted++
		if long {
			out.LongMissing++
		}
		if n := int(e.Season); len(out.Seasons) == 0 || out.Seasons[len(out.Seasons)-1] != n {
			out.Seasons = append(out.Seasons, n)
		}
	}
	return out
}

// TitleOfVersion returns the id of the Title a Version belongs to, or ErrNotFound.
func (s *Service) TitleOfVersion(ctx context.Context, versionID int64) (int64, error) {
	id, err := db.New(s.st.Read()).GetTitleOfVersion(ctx, versionID)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return id, err
}

// Get returns one Title in detail.
func (s *Service) Get(ctx context.Context, id int64, view View) (Detail, error) {
	q := db.New(s.st.Read())
	t, err := q.GetTitle(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return Detail{}, ErrNotFound
	}
	if err != nil {
		return Detail{}, err
	}
	versions, err := q.ListVersionsOfTitle(ctx, id)
	if err != nil {
		return Detail{}, err
	}
	files, err := q.ListFilesOfTitle(ctx, id)
	if err != nil {
		return Detail{}, err
	}
	dates, err := q.ListReleaseDatesOfTitle(ctx, id)
	if err != nil {
		return Detail{}, err
	}
	aliases, err := q.ListAliasesOfTitle(ctx, id)
	if err != nil {
		return Detail{}, err
	}

	d := Detail{
		ID: t.ID, Kind: Kind(t.Kind), TMDBID: int(t.TmdbID.Int64), TVDBID: int(t.TvdbID.Int64), IMDbID: t.ImdbID.String,
		Title: t.Title, OriginalTitle: t.OriginalTitle, PrimaryTitle: t.PrimaryTitle, Year: int(t.Year.Int64),
		OriginalLanguage: t.OriginalLanguage, Overview: t.Overview, Runtime: int(t.Runtime.Int64), PosterPath: t.PosterPath.String,
		Monitored: t.Monitored == 1, MetadataFrozen: t.MetadataFrozen == 1, RootFolder: t.RootFolder, Folder: t.Folder.String,
		AddedAt: parseTime(t.AddedAt), RefreshedAt: parseTime(t.RefreshedAt), Rating: ratingOf(t),
	}
	if t.Kind == string(Series) {
		d.SeriesStatus = t.TvdbStatus
	}
	d.ReleaseDates = releaseDatesOf(dates)
	d.ReleaseSeenAt = optTime(t.ReleaseSeenAt)
	for _, a := range aliases {
		d.Aliases = append(d.Aliases, Alias{Title: a.Alias, Country: a.Country, Language: a.Language})
	}
	misfits, err := misfitSet(ctx, q)
	if err != nil {
		return Detail{}, err
	}
	originals, err := originalSet(ctx, q)
	if err != nil {
		return Detail{}, err
	}
	reported, err := reportedSet(ctx, q)
	if err != nil {
		return Detail{}, err
	}
	fileOfVersion := map[int64]*File{}
	versionSize := map[int64]int64{}
	for _, f := range files {
		versionSize[f.VersionID] += f.Size
		fl := fileOf(f)
		fl.Misfit = misfits[f.ID]
		fl.Original = originals[f.ID]
		fl.Reported = reported[[2]int64{f.ID, 0}]
		fileOfVersion[f.VersionID] = &fl
	}
	var epsOf []db.Episode
	var released map[int64]*time.Time
	heldBy := heldMap{}
	grabbing := map[int64]map[int64]bool{} // Version, then episode
	if d.Kind == Series {
		d.SeriesMonitor = Monitor(t.SeriesMonitor.String)
		d.MonitorOpts = optionsOf(t)
		seasons, err := q.ListSeasonsOfTitle(ctx, id)
		if err != nil {
			return Detail{}, err
		}
		seasonMonitored := false
		for _, se := range seasons {
			d.Seasons = append(d.Seasons, Season{Number: int(se.Number), Monitored: se.Monitored == 1})
			seasonMonitored = seasonMonitored || se.Monitored == 1
		}
		if epsOf, err = q.ListEpisodesOfTitle(ctx, id); err != nil {
			return Detail{}, err
		}
		d.Monitored = titleMonitored(t, seasonMonitored, epsOf)
		fes, err := q.ListFileEpisodesOfTitle(ctx, id)
		if err != nil {
			return Detail{}, err
		}
		var fe []fileEp
		for _, r := range fes {
			fe = append(fe, fileEp{r.VersionID, r.EpisodeID, r.Score})
		}
		heldBy = heldOf(fe)
		gs, err := q.ListGrabbingEpisodesOfTitle(ctx, sql.NullInt64{Int64: id, Valid: true})
		if err != nil {
			return Detail{}, err
		}
		for _, g := range gs {
			if grabbing[g.VersionID.Int64] == nil {
				grabbing[g.VersionID.Int64] = map[int64]bool{}
			}
			grabbing[g.VersionID.Int64][g.EpisodeID] = true
		}
		filed, err := filedOfTitle(ctx, q, id)
		if err != nil {
			return Detail{}, err
		}
		released = releasedOf(epsOf, filed, airClockOf(t))
		fileOfVersion = map[int64]*File{} // a Series Version holds a file per episode; the heat map shows them
	}
	for _, v := range versions {
		fl := fileOfVersion[v.ID]
		var st State
		var since *time.Time
		var long bool
		var cov *Coverage
		if d.Kind == Series {
			units := unitsOf(epsOf, released, heldBy[v.ID], parseTime(v.AddedAt))
			for i, e := range epsOf {
				units[i].Grabbing = grabbing[v.ID][e.ID]
			}
			st, since = SeriesState(units, view.Now)
			long = anyLongMissing(units, view.Now)
			cov = coverageOf(units, versionSize[v.ID], view.Now)
		} else {
			st, since, long = stateOf(d.Monitored, fl != nil && !fl.Misfit, d.ReleaseDates, t.ReleaseSeenAt, parseTime(v.AddedAt), view)
		}
		d.Versions = append(d.Versions, Version{
			ID: v.ID, Slot: slotOf(v.Slot), Profile: v.ProfileKey, State: st, LongMissing: long,
			WantedSince: since, File: fl, AddedAt: parseTime(v.AddedAt), Coverage: cov,
		})
	}
	return d, nil
}

// titleMonitored is whether a Title is monitored: a Movie by its flag, a Series by its mode not being none or by any of
// its seasons (seasonMonitored) or episodes (episodes) being monitored: a monitored episode is searched for when it airs.
func titleMonitored(t db.Title, seasonMonitored bool, episodes []db.Episode) bool {
	if Kind(t.Kind) == Series {
		return Monitor(t.SeriesMonitor.String) != MonitorNone || seasonMonitored || slices.ContainsFunc(episodes, func(e db.Episode) bool { return e.Monitored == 1 })
	}
	return t.Monitored == 1
}
