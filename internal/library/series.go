package library

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/hyprsh/kestrel/internal/library/db"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/slot"
)

var (
	// ErrNotASeries rejects a Series-only operation on a Movie.
	ErrNotASeries = errors.New("not a Series")
)

// AddSeries is a Series to add: TMDB's details, TheTVDB's seasons and episodes
// and the household's choices.
type AddSeries struct {
	TMDB metadata.SeriesDetails
	TVDB metadata.TVDBSeries
	// PrimaryLanguage (ISO 639-1) picks the Primary-Language title.
	PrimaryLanguage string
	Monitor         Monitor
	Versions        []VersionSpec
	RootFolder      string
	// Seasons, when not nil, are the seasons monitored at add, Specials
	// included when named; Monitor then decides only seasons that have not
	// started airing, and what arrives later. A season TheTVDB does not list
	// is an *UnknownSeasonError.
	Seasons []int
}

// Season is a season of a Series; season 0 is Specials.
type Season struct {
	Number    int
	Monitored bool
}

// EpisodeCell is one episode's state in one Slot's Version.
type EpisodeCell struct {
	State State
	Score *int // of the file holding it, when there is one
	// HasFile is true when a file holds the episode, even a misfit one (which
	// leaves the cell Wanted).
	HasFile bool
	// File is that file; nil when HasFile is false.
	File *EpisodeFile
	// LongMissing is true for a Wanted cell that has been Wanted for more than
	// LongMissingAfter. A cell a Grab in flight covers is Downloading, not this.
	LongMissing bool
	// Reported says an open Report names the episode's file for this episode:
	// any acceptable Release replaces it whatever its Score or Cutoff. A file
	// holding several episodes is reported only for the ones a Report covers.
	Reported bool
}

// EpisodeFile is a file holding one or more episodes of a Version.
type EpisodeFile struct {
	ID   int64
	Path string
	Size int64
	// ReleaseName is the name of the Release the file came from.
	ReleaseName string
	// ParsedRelease and Probe are the JSON snapshots Imports wrote; "" when none.
	ParsedRelease string
	Probe         string
	ImportedAt    time.Time
	// EpisodeIDs are every episode the file holds, in aired order.
	EpisodeIDs []int64
	// Original marks an Original (see File).
	Original bool
}

// Episode is an episode with a cell per Slot that has a Version.
type Episode struct {
	ID     int64
	Season int
	Number int
	Name   string // the original title; "" for a Placeholder Episode
	// TVDBID is TheTVDB's id of the episode; 0 for a Placeholder Episode.
	TVDBID int
	// PrimaryName is the title in the Primary Language, Name where TheTVDB has
	// no translation or none was fetched yet.
	PrimaryName string
	AirDate     *time.Time // the TheTVDB air date; nil when it has none
	// Released is when it counts as released (releasedOf): the air date, or for
	// an undated episode when a later one was first out, or its first file's
	// import if that came first. nil while it is not.
	Released  *time.Time
	Monitored bool
	// Placeholder is set for a Placeholder Episode: one Kestrel added because a
	// Release named it before TheTVDB listed it.
	Placeholder bool
	// Cells is keyed by slot.Slot and holds a cell only where the Title has a Version; reads of the others give nil.
	Cells map[slot.Slot]*EpisodeCell
}

func parseDate(s sql.NullString) *time.Time {
	if !s.Valid || s.String == "" {
		return nil
	}
	v := s.String
	if len(v) == 10 && v[4] == '-' && v[7] == '-' {
		y, ok1 := parse4Digits(v, 0)
		mo, ok2 := parse2Digits(v, 5)
		d, ok3 := parse2Digits(v, 8)
		if ok1 && ok2 && ok3 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 {
			t := time.Date(y, time.Month(mo), d, 0, 0, 0, 0, time.UTC)
			return &t
		}
	}
	t, err := time.Parse("2006-01-02", v)
	if err != nil {
		return nil
	}
	return &t
}

func boolInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

// AddSeries adds a Series with its seasons, episodes and Versions in one
// transaction and returns its id. Monitoring follows the mode (PRD Settled 10)
// or the Seasons asked for;
// each Version's search_state is due now for every season but Specials. A
// Series already in the Library is an *ExistsError.
func (s *Service) AddSeries(ctx context.Context, a AddSeries) (int64, error) {
	if len(a.Versions) == 0 {
		return 0, ErrNoVersions
	}
	if !a.Monitor.Valid() {
		return 0, fmt.Errorf("library: %w %q", ErrUnknownMode, a.Monitor)
	}
	seen := map[slot.Slot]bool{}
	for _, v := range a.Versions {
		if seen[v.Slot] {
			return 0, ErrDuplicateSlot
		}
		seen[v.Slot] = true
	}
	if err := checkSeasons(a.Seasons, a.TVDB.Episodes); err != nil {
		return 0, err
	}
	nowT := s.clock()
	now := ts(nowT)

	tx, err := s.st.Write().BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	q := db.New(tx)

	id, seasons, err := insertSeries(ctx, q, a, nowT)
	if err != nil {
		return 0, err
	}
	for _, v := range a.Versions {
		vid, err := q.InsertVersion(ctx, db.InsertVersionParams{TitleID: id, Slot: v.Slot.Key(), ProfileKey: v.Profile, AddedAt: now})
		if err != nil {
			return 0, fmt.Errorf("library: add the %s Version under %q: %w", v.Slot, v.Profile, err)
		}
		for _, n := range seasons {
			if n == 0 {
				continue // Specials are never searched automatically
			}
			if err := q.InsertSearchState(ctx, db.InsertSearchStateParams{
				VersionID: vid, Season: sql.NullInt64{Int64: int64(n), Valid: true},
				NextMissingAt: sql.NullString{String: now, Valid: true}, NextUpgradeAt: sql.NullString{String: now, Valid: true}, Fresh: 1,
			}); err != nil {
				return 0, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	s.recordTitleAdded(ctx, id, Series, a.TMDB.Title, len(a.Versions))
	return id, nil
}

// insertSeries writes a new Series Title with its aliases, ratings, seasons and
// episodes, and returns its id and season numbers. A Series already in the
// Library is an *ExistsError.
func insertSeries(ctx context.Context, q *db.Queries, a AddSeries, nowT time.Time) (int64, []int, error) {
	d := a.TMDB
	primary := d.TitleIn(a.PrimaryLanguage)
	if primary == "" {
		primary = d.Title
	}
	now := ts(nowT)
	existing, err := q.FindTitlesByTMDB(ctx, string(Series))
	if err != nil {
		return 0, nil, err
	}
	for _, e := range existing {
		if e.TmdbID.Int64 == int64(d.TMDBID) {
			return 0, nil, &ExistsError{ID: e.ID}
		}
	}
	if id, err := q.FindTitleByTVDB(ctx, nullInt(a.TVDB.ID)); err == nil {
		return 0, nil, &ExistsError{ID: id}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	voteAverage, voteCount := ratingColumns(d.Rating)
	id, err := q.InsertTitle(ctx, db.InsertTitleParams{
		Kind: string(Series), TmdbID: nullInt(d.TMDBID), TvdbID: nullInt(a.TVDB.ID), ImdbID: nullStr(d.IMDbID),
		Title: d.Title, OriginalTitle: d.OriginalTitle, PrimaryTitle: primary,
		Year: nullInt(d.Year), OriginalLanguage: d.OriginalLanguage, Overview: d.Overview,
		Runtime: nullInt(d.Runtime), PosterPath: nullStr(d.PosterPath), Monitored: 1,
		SeriesMonitor: nullStr(string(a.Monitor)),
		RootFolder:    a.RootFolder, AddedAt: now, RefreshedAt: now,
		TmdbVoteAverage: voteAverage, TmdbVoteCount: voteCount,
	})
	if err != nil {
		return 0, nil, err
	}
	if err := setSeriesAiring(ctx, q, id, d, a.TVDB); err != nil {
		return 0, nil, err
	}
	for _, al := range d.Aliases {
		if err := q.InsertAlias(ctx, db.InsertAliasParams{TitleID: id, Alias: al.Title, Country: al.Country}); err != nil {
			return 0, nil, err
		}
	}
	for _, tr := range d.Translations {
		if tr.Title == "" {
			continue
		}
		if err := q.InsertAlias(ctx, db.InsertAliasParams{TitleID: id, Alias: tr.Title, Country: tr.Country, Language: tr.Language}); err != nil {
			return 0, nil, err
		}
	}
	for _, al := range a.TVDB.Aliases {
		if err := q.InsertAlias(ctx, db.InsertAliasParams{TitleID: id, Alias: al}); err != nil {
			return 0, nil, err
		}
	}
	for _, r := range d.Ratings {
		if err := q.InsertReleaseDate(ctx, db.InsertReleaseDateParams{
			TitleID: id, Country: r.Country, Type: int64(r.Type), Date: ts(r.Date), Certification: r.Certification,
		}); err != nil {
			return 0, nil, err
		}
	}

	eps := oncePerPlace(a.TVDB.Episodes)
	sort.SliceStable(eps, func(i, j int) bool {
		if eps[i].Season != eps[j].Season {
			return eps[i].Season < eps[j].Season
		}
		return eps[i].Number < eps[j].Number
	})
	seasonMonitored := map[int]bool{}
	started := startedSeasons(eps, nowT)
	var seasons []int
	for _, e := range eps {
		if _, ok := seasonMonitored[e.Season]; !ok {
			seasonMonitored[e.Season] = false
			seasons = append(seasons, e.Season)
		}
		on := a.monitorsAtAdd(e, started, nowT)
		seasonMonitored[e.Season] = seasonMonitored[e.Season] || on
		var air sql.NullString
		if e.Aired != nil {
			air = sql.NullString{String: e.Aired.Format("2006-01-02"), Valid: true}
		}
		if err := q.InsertEpisode(ctx, db.InsertEpisodeParams{
			TitleID: id, Season: int64(e.Season), Number: int64(e.Number), TvdbID: nullInt(e.ID), Name: e.Name, AirDate: air, Monitored: boolInt(on),
			PrimaryName: e.PrimaryName, Overview: e.Overview,
		}); err != nil {
			return 0, nil, err
		}
	}
	for _, n := range seasons {
		if err := q.InsertSeason(ctx, db.InsertSeasonParams{TitleID: id, Number: int64(n), Monitored: boolInt(seasonMonitored[n])}); err != nil {
			return 0, nil, err
		}
	}
	return id, seasons, nil
}

// oncePerPlace is the episodes TheTVDB lists with one per season and number:
// where it lists two at the same place, the one with the lower TheTVDB id, so
// every refresh keeps the same one.
func oncePerPlace(eps []metadata.Episode) []metadata.Episode {
	out := make([]metadata.Episode, 0, len(eps))
	at := map[[2]int]int{}
	for _, e := range eps {
		ref := [2]int{e.Season, e.Number}
		i, ok := at[ref]
		if !ok {
			at[ref] = len(out)
			out = append(out, e)
		} else if e.ID < out[i].ID {
			out[i] = e
		}
	}
	return out
}

// setSeriesAiring stores a Series' network (TMDB's, else TheTVDB's), its
// TheTVDB status and its air time with the zone it is in. What the providers
// do not say leaves the stored value alone.
func setSeriesAiring(ctx context.Context, q *db.Queries, id int64, d metadata.SeriesDetails, tv metadata.TVDBSeries) error {
	network := d.Network
	if network == "" {
		network = tv.Network
	}
	return q.SetSeriesAiring(ctx, db.SetSeriesAiringParams{
		Network: network, TvdbStatus: tv.Status, AirTime: tv.AirsTime, AirTimezone: tv.AirsTimezone, ID: id,
	})
}

// fileEp is a file covering an episode of a Version.
type fileEp struct {
	version, episode int64
	score            sql.NullInt64
}

// heldMap maps a Version id to the episodes it holds a file for, and to the
// Score of that file.
type heldMap map[int64]map[int64]*int

func heldOf(rows []fileEp) heldMap {
	out := heldMap{}
	for _, r := range rows {
		if out[r.version] == nil {
			out[r.version] = map[int64]*int{}
		}
		var sc *int
		if r.score.Valid {
			n := int(r.score.Int64)
			sc = &n
		}
		out[r.version][r.episode] = sc
	}
	return out
}

// unitsOf are one Series Version's episodes as Units at its added time;
// released is the Series' releasedOf.
func unitsOf(eps []db.Episode, released map[int64]*time.Time, held map[int64]*int, addedAt time.Time) []Unit {
	out := make([]Unit, 0, len(eps))
	for _, e := range eps {
		_, has := held[e.ID]
		out = append(out, Unit{Monitored: e.Monitored == 1, HasFile: has, Released: released[e.ID], AddedAt: addedAt, Special: e.Season == 0})
	}
	return out
}

// Episodes lists a Series' episodes in aired order, each with a cell per Slot
// that has a Version.
func (s *Service) Episodes(ctx context.Context, titleID int64, view View) ([]Episode, error) {
	q := db.New(s.st.Read())
	t, err := q.GetTitle(ctx, titleID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if Kind(t.Kind) != Series {
		return nil, ErrNotASeries
	}
	versions, err := q.ListVersionsOfTitle(ctx, titleID)
	if err != nil {
		return nil, err
	}
	eps, err := q.ListEpisodesOfTitle(ctx, titleID)
	if err != nil {
		return nil, err
	}
	fe, err := q.ListFileEpisodesOfTitle(ctx, titleID)
	if err != nil {
		return nil, err
	}
	var rows []fileEp
	for _, r := range fe {
		rows = append(rows, fileEp{r.VersionID, r.EpisodeID, r.Score})
	}
	heldBy := heldOf(rows)
	filed, err := filedOfTitle(ctx, q, titleID)
	if err != nil {
		return nil, err
	}
	released := releasedOf(eps, filed, airClockOf(t))
	gs, err := q.ListGrabbingEpisodesOfTitle(ctx, sql.NullInt64{Int64: titleID, Valid: true})
	if err != nil {
		return nil, err
	}
	grabbing := map[[2]int64]bool{} // Version, then episode
	for _, g := range gs {
		grabbing[[2]int64{g.VersionID.Int64, g.EpisodeID}] = true
	}
	all, err := q.ListAllFileEpisodesOfTitle(ctx, titleID)
	if err != nil {
		return nil, err
	}
	// A file holding several episodes is one EpisodeFile shared by their cells.
	files := map[int64]*EpisodeFile{}
	fileOf := map[[2]int64]*EpisodeFile{}
	order := map[int64]int{}
	for i, e := range eps {
		order[e.ID] = i
	}
	for _, r := range all {
		f := files[r.FileID]
		if f == nil {
			f = &EpisodeFile{ID: r.FileID, Path: r.Path, Size: r.Size, ReleaseName: r.ReleaseName, ParsedRelease: r.ParsedRelease.String, Probe: r.Probe.String, ImportedAt: parseTime(r.ImportedAt)}
			files[r.FileID] = f
		}
		f.EpisodeIDs = append(f.EpisodeIDs, r.EpisodeID)
		fileOf[[2]int64{r.VersionID, r.EpisodeID}] = f
	}
	originals, err := originalSet(ctx, q)
	if err != nil {
		return nil, err
	}
	reported, err := reportedSet(ctx, q)
	if err != nil {
		return nil, err
	}
	for _, f := range files {
		sort.Slice(f.EpisodeIDs, func(i, j int) bool { return order[f.EpisodeIDs[i]] < order[f.EpisodeIDs[j]] })
		f.Original = originals[f.ID]
	}
	out := make([]Episode, 0, len(eps))
	for _, e := range eps {
		ep := Episode{ID: e.ID, Season: int(e.Season), Number: int(e.Number), TVDBID: int(e.TvdbID.Int64), Name: e.Name, PrimaryName: e.PrimaryName, AirDate: parseDate(e.AirDate), Released: released[e.ID], Monitored: e.Monitored == 1,
			Placeholder: e.PlaceholderAt.Valid}
		if ep.PrimaryName == "" {
			ep.PrimaryName = ep.Name
		}
		for _, v := range versions {
			score, has := heldBy[v.ID][e.ID]
			u := Unit{Monitored: ep.Monitored, HasFile: has, Released: ep.Released, AddedAt: parseTime(v.AddedAt)}
			st, _ := StateAt(u, view.Now)
			long := false
			if st == Wanted && grabbing[[2]int64{v.ID, e.ID}] {
				st = Downloading // a Grab in flight is filling it
			} else {
				long = IsLongMissing(u, view.Now)
			}
			f := fileOf[[2]int64{v.ID, e.ID}]
			if ep.Cells == nil {
				ep.Cells = map[slot.Slot]*EpisodeCell{}
			}
			cell := &EpisodeCell{State: st, Score: score, HasFile: f != nil, File: f, LongMissing: long}
			cell.Reported = f != nil && reported[[2]int64{f.ID, e.ID}]
			ep.Cells[slotOf(v.Slot)] = cell
		}
		out = append(out, ep)
	}
	return out, nil
}

// seriesOf loads a Title and checks it is a Series.
func (s *Service) seriesTx(ctx context.Context, q *db.Queries, id int64) error {
	t, err := q.GetTitle(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if Kind(t.Kind) != Series {
		return ErrNotASeries
	}
	return nil
}

func (s *Service) writeSeries(ctx context.Context, id int64, fn func(q *db.Queries) error) error {
	tx, err := s.st.Write().BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	q := db.New(tx)
	if err := s.seriesTx(ctx, q, id); err != nil {
		return err
	}
	if err := fn(q); err != nil {
		return err
	}
	if err := q.RefreshSeasonsMonitored(ctx, id); err != nil {
		return err
	}
	return tx.Commit()
}

// SetSeriesMonitor changes a Series' mode and applies it to every episode and
// season now, Specials excepted.
func (s *Service) SetSeriesMonitor(ctx context.Context, id int64, mode Monitor) error {
	if !mode.Valid() {
		return fmt.Errorf("library: %w %q", ErrUnknownMode, mode)
	}
	changed := false
	err := s.writeSeries(ctx, id, func(q *db.Queries) error {
		var err error
		changed, err = applySeriesMode(ctx, q, id, mode, s.clock())
		return err
	})
	if err == nil && changed {
		s.recordTitleMonitoring(ctx, id, mode != MonitorNone, mode)
	}
	return err
}

// applySeriesMode sets a Series' mode and applies it to every episode, and
// reports whether that changed anything. The caller refreshes the seasons.
func applySeriesMode(ctx context.Context, q *db.Queries, id int64, mode Monitor, now time.Time) (bool, error) {
	return applySeries(ctx, q, id, mode, nil, now)
}

func optionsOf(t db.Title) MonitorOptions {
	return MonitorOptions{NewSeasons: t.MonitorNewSeasons == 1, Specials: t.MonitorSpecials == 1}
}

// SetSeriesMonitorOptions sets a Series' two switches (nil leaves one as it is). Turning Specials on or off
// applies the mode to season 0 now; new seasons only matters for seasons that come later.
func (s *Service) SetSeriesMonitorOptions(ctx context.Context, id int64, newSeasons, specials *bool) error {
	var was, now MonitorOptions
	err := s.writeSeries(ctx, id, func(q *db.Queries) error {
		t, err := q.GetTitle(ctx, id)
		if err != nil {
			return err
		}
		was = optionsOf(t)
		now = was
		if newSeasons != nil {
			now.NewSeasons = *newSeasons
		}
		if specials != nil {
			now.Specials = *specials
		}
		if err := q.SetSeriesMonitorOptions(ctx, db.SetSeriesMonitorOptionsParams{MonitorNewSeasons: boolInt(now.NewSeasons), MonitorSpecials: boolInt(now.Specials), ID: id}); err != nil {
			return err
		}
		_, err = applySeries(ctx, q, id, Monitor(t.SeriesMonitor.String), &now, s.clock())
		return err
	})
	if err == nil && now != was && !s.off(ctx) {
		_, name := s.nameOf(ctx, id)
		var parts []string
		if now.NewSeasons != was.NewSeasons {
			parts = append(parts, "new seasons "+onOff(now.NewSeasons))
		}
		if now.Specials != was.Specials {
			parts = append(parts, "Specials "+onOff(now.Specials))
		}
		s.recordMonitoring(ctx, id, "options", titleLabel(Series, name)+": "+strings.Join(parts, ", "),
			map[string]any{"monitor_new_seasons": now.NewSeasons, "monitor_specials": now.Specials})
	}
	return err
}

// applySeries applies the mode to every episode with the Series' options (opts nil: the stored ones). A change
// of options only touches Specials, since the other seasons already follow the mode.
func applySeries(ctx context.Context, q *db.Queries, id int64, mode Monitor, opts *MonitorOptions, now time.Time) (bool, error) {
	t, err := q.GetTitle(ctx, id)
	if err != nil {
		return false, err
	}
	changed := t.SeriesMonitor.String != string(mode)
	if changed {
		if err := q.SetSeriesMonitor(ctx, db.SetSeriesMonitorParams{SeriesMonitor: nullStr(string(mode)), ID: id}); err != nil {
			return false, err
		}
	}
	o := optionsOf(t)
	if opts != nil {
		o = *opts
	}
	eps, err := q.ListEpisodesOfTitle(ctx, id)
	if err != nil {
		return false, err
	}
	for _, e := range eps {
		on := boolInt(mode.Monitors(o, int(e.Season), parseDate(e.AirDate), now, false))
		if on == e.Monitored {
			continue
		}
		changed = true
		if err := q.SetEpisodeMonitored(ctx, db.SetEpisodeMonitoredParams{Monitored: on, ID: e.ID}); err != nil {
			return false, err
		}
	}
	return changed, nil
}

// SetSeasonMonitored monitors or unmonitors a season and all its episodes.
func (s *Service) SetSeasonMonitored(ctx context.Context, id int64, season int, monitored bool) error {
	err := s.writeSeries(ctx, id, func(q *db.Queries) error {
		seasons, err := q.ListSeasonsOfTitle(ctx, id)
		if err != nil {
			return err
		}
		found := false
		for _, se := range seasons {
			found = found || int(se.Number) == season
		}
		if !found {
			return ErrNotFound
		}
		if err := q.SetSeasonEpisodesMonitored(ctx, db.SetSeasonEpisodesMonitoredParams{Monitored: boolInt(monitored), TitleID: id, Season: int64(season)}); err != nil {
			return err
		}
		return q.SetSeasonMonitored(ctx, db.SetSeasonMonitoredParams{Monitored: boolInt(monitored), TitleID: id, Number: int64(season)})
	})
	if err == nil && !s.off(ctx) {
		_, name := s.nameOf(ctx, id)
		s.recordMonitoring(ctx, id, "season", fmt.Sprintf("%s season %d %s", titleLabel(Series, name), season, onOff(monitored)),
			map[string]any{"season": season, "monitored": monitored})
	}
	return err
}

// SetEpisodesMonitored monitors or unmonitors episodes of a Series. An id that
// is not one of the Series' episodes is ErrNotFound and changes nothing.
func (s *Service) SetEpisodesMonitored(ctx context.Context, id int64, episodeIDs []int64, monitored bool) error {
	err := s.writeSeries(ctx, id, func(q *db.Queries) error {
		eps, err := q.ListEpisodesOfTitle(ctx, id)
		if err != nil {
			return err
		}
		own := map[int64]bool{}
		for _, e := range eps {
			own[e.ID] = true
		}
		for _, eid := range episodeIDs {
			if !own[eid] {
				return ErrNotFound
			}
		}
		for _, eid := range episodeIDs {
			if err := q.SetEpisodeMonitored(ctx, db.SetEpisodeMonitoredParams{Monitored: boolInt(monitored), ID: eid}); err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil && !s.off(ctx) {
		_, name := s.nameOf(ctx, id)
		s.recordMonitoring(ctx, id, "episodes", fmt.Sprintf("%s: %s %s", titleLabel(Series, name), plural(len(episodeIDs), "episode"), onOff(monitored)),
			map[string]any{"episode_ids": episodeIDs, "monitored": monitored})
	}
	return err
}
