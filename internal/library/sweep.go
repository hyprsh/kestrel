package library

import (
	"context"
	"database/sql"
	"slices"
	"sync"
	"time"

	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/library/db"
	"github.com/hyprsh/kestrel/internal/slot"
)

// The sweeps' cadences.
const (
	oneDay = 24 * time.Hour
	// UpgradeEvery is how long a Filled Version waits between Upgrade searches.
	UpgradeEvery = 30 * oneDay
	// LongMissingEvery is how often a Long Missing Version is searched, forever.
	LongMissingEvery = 30 * oneDay
	// RetryAfter is when a search that could not be completed (an indexer failed, a
	// Grab could not be sent) is tried again.
	RetryAfter = 15 * time.Minute
)

// OldAfter is how long after the content came out a Version may become Wanted and
// still get the early cadence: one that became Wanted later than this (added long
// after the release) is Old and goes the slow way.
const OldAfter = 30 * oneDay

// NextMissing is when a Wanted Version, searched at `searched`, is searched next. It
// follows how recent the content is: `recency` is a Movie's release or a season's
// latest aired episode, `since` when it became Wanted (the later of the release and
// the add).
//
// Recent (it became Wanted within OldAfter of the recency): one day, three days
// and seven days after it became Wanted, then weekly, then every 30 days once it is
// Long Missing (LongMissingAfter after the recency).
//
// Old (added more than OldAfter after the recency): at once, once more a day
// later, then every 30 days.
//
// It never gives up.
func NextMissing(recency, since, searched time.Time) time.Time {
	if since.Sub(recency) > OldAfter {
		if searched.Sub(since) < oneDay {
			return since.Add(oneDay)
		}
		return searched.Add(LongMissingEvery)
	}
	age := searched.Sub(since)
	for _, m := range []time.Duration{oneDay, 3 * oneDay, 7 * oneDay} {
		if age < m {
			return since.Add(m)
		}
	}
	if searched.Sub(recency) <= LongMissingAfter {
		return searched.Add(7 * oneDay)
	}
	return searched.Add(LongMissingEvery)
}

// FailureBackoff is how long a Version waits after its nth search in a row that could not finish:
// RetryAfter, doubling each time (15 min, 30 min, 1 h, ...). MarkMissingSearched caps it at the
// row's normal next search.
func FailureBackoff(n int) time.Duration {
	return RetryAfter << min(max(n-1, 0), 20)
}

// WithCountry sets where the household's release-date country comes from;
// without it the sweeps read Movie release dates with no country in mind.
func (s *Service) WithCountry(f func(context.Context) string) *Service {
	s.country = f
	return s
}

// sweepRow is one search_state row with what the sweeps need to know of its Version.
type sweepRow struct {
	id, versionID, titleID   int64
	nextMissing, lastMissing *time.Time
	fresh                    bool // added in the UI or by a Request and not searched yet
	nextUpgrade, lastUpgrade *time.Time
	wanted                   bool
	wantedEps                int       // a Series season's Wanted episodes
	dateless                 bool      // a Movie with no release date anywhere not yet counting as released: searched weekly
	since                    time.Time // when it became Wanted: the latest among a season's Wanted episodes
	released                 time.Time // when a Movie came out in the household's country; zero if unknown or a Series
	aired                    time.Time // when a Series season's latest episode aired; zero if none has or a Movie
	failures                 int       // searches of the row in a row that could not finish
	versionFilled            bool      // the Version as a whole is Filled: it is up for Upgrades
	requestedBy              string    // the history.Trigger key of who made the row due now by hand, else ""
}

func optTime(n sql.NullString) *time.Time {
	if !n.Valid {
		return nil
	}
	t := parseTime(n.String)
	return &t
}

// sweepRows reads every search_state row of a monitored Title and works out, at
// now, whether it is Wanted and since when. Unmonitored Titles get no rows.
func (s *Service) sweepRows(ctx context.Context, now time.Time) ([]sweepRow, error) {
	return s.sweepRowsOf(ctx, now, nil)
}

var (
	sweepTables      = []string{"titles", "versions", "files", "file_misfits", "file_episodes", "title_release_dates", "episodes", "search_state"}
	dueMissingTables = []string{"titles", "versions", "files", "file_misfits", "file_episodes", "title_release_dates", "episodes", "search_state", "request_slots"}
)

type sweepCache struct {
	mu          sync.Mutex
	dueGen      uint64
	dueCountry  string
	dueNow      time.Time
	dueValid    bool
	due         []Due
	nextGen     uint64
	nextCountry string
	nextNow     time.Time
	nextByTitle map[int64]map[int64]NextSearch
}

type fileRef struct {
	id, versionID int64
}

// sweepData is what sweepRowsOf works from: the rows of the tables, of every Title or only of some.
type sweepData struct {
	states     []db.SearchState
	titles     []db.Title
	versions   []db.Version
	files      []fileRef
	dates      []db.TitleReleaseDate
	eps        []db.Episode
	fileEps    []fileEp
	firstFiled []db.ListFirstFiledRow
}

// readSweepData reads the tables for the Titles `only` (every Title when nil), so a Title page or a list of Wanted rows does
// not read the whole Library. Uses slim projections that omit overviews, episode names, and parsed_release/probe JSON.
func readSweepData(ctx context.Context, q *db.Queries, only []int64) (d sweepData, err error) {
	if only != nil {
		if len(only) == 0 {
			return d, nil
		}
		if d.states, err = q.ListSearchStatesOfTitles(ctx, only); err != nil || len(d.states) == 0 {
			return d, err
		}
		titleRows, err := q.ListTitlesByIDsForList(ctx, only)
		if err != nil {
			return d, err
		}
		d.titles = make([]db.Title, len(titleRows))
		for i, t := range titleRows {
			d.titles[i] = db.Title(t)
		}
		if d.versions, err = q.ListVersionsOfTitles(ctx, only); err != nil {
			return d, err
		}
		fs, err := q.ListFileSizesOfTitles(ctx, only)
		if err != nil {
			return d, err
		}
		d.files = make([]fileRef, len(fs))
		for i, f := range fs {
			d.files[i] = fileRef{id: f.ID, versionID: f.VersionID}
		}
		if d.dates, err = q.ListReleaseDatesOfTitles(ctx, only); err != nil {
			return d, err
		}
		epRows, err := q.ListEpisodesOfTitlesForList(ctx, only)
		if err != nil {
			return d, err
		}
		d.eps = make([]db.Episode, len(epRows))
		for i, e := range epRows {
			d.eps[i] = db.Episode(e)
		}
		if len(d.files) > 0 && len(d.eps) > 0 {
			fe, err := q.ListFileEpisodesOfTitles(ctx, only)
			if err != nil {
				return d, err
			}
			d.fileEps = make([]fileEp, len(fe))
			for i, r := range fe {
				d.fileEps[i] = fileEp{r.VersionID, r.EpisodeID, r.Score}
			}
			ff, err := q.ListFirstFiledOfTitles(ctx, only)
			if err != nil {
				return d, err
			}
			d.firstFiled = make([]db.ListFirstFiledRow, len(ff))
			for i, r := range ff {
				d.firstFiled[i] = db.ListFirstFiledRow(r)
			}
		}
		return d, nil
	}
	if d.states, err = q.ListSearchStates(ctx); err != nil || len(d.states) == 0 {
		return d, err
	}
	titleRows, err := q.ListTitlesForList(ctx)
	if err != nil {
		return d, err
	}
	d.titles = make([]db.Title, len(titleRows))
	for i, t := range titleRows {
		d.titles[i] = db.Title(t)
	}
	if d.versions, err = q.ListVersions(ctx); err != nil {
		return d, err
	}
	fs, err := q.ListFileSizes(ctx)
	if err != nil {
		return d, err
	}
	d.files = make([]fileRef, len(fs))
	for i, f := range fs {
		d.files[i] = fileRef{id: f.ID, versionID: f.VersionID}
	}
	if d.dates, err = q.ListAllReleaseDates(ctx); err != nil {
		return d, err
	}
	epRows, err := q.ListEpisodesForList(ctx)
	if err != nil {
		return d, err
	}
	d.eps = make([]db.Episode, len(epRows))
	for i, e := range epRows {
		d.eps[i] = db.Episode(e)
	}
	if len(d.files) > 0 && len(d.eps) > 0 {
		fe, err := q.ListFileEpisodes(ctx)
		if err != nil {
			return d, err
		}
		d.fileEps = make([]fileEp, len(fe))
		for i, r := range fe {
			d.fileEps[i] = fileEp{r.VersionID, r.EpisodeID, r.Score}
		}
		if d.firstFiled, err = q.ListFirstFiled(ctx); err != nil {
			return d, err
		}
	}
	return d, nil
}

// sweepRowsOf is sweepRows for the monitored Titles among `only`, or for every Title when `only` is nil.
func (s *Service) sweepRowsOf(ctx context.Context, now time.Time, only []int64) ([]sweepRow, error) {
	q := db.New(s.st.Read())
	d, err := readSweepData(ctx, q, only)
	if err != nil {
		return nil, err
	}
	if len(d.states) == 0 {
		return nil, nil
	}
	states, titles, versions, files, dates, allEps := d.states, d.titles, d.versions, d.files, d.dates, d.eps
	var misfits map[int64]bool
	if len(files) > 0 {
		if misfits, err = misfitSet(ctx, q); err != nil {
			return nil, err
		}
	}
	country := ""
	if s.country != nil {
		country = s.country(ctx)
	}

	titleOf := make(map[int64]db.Title, len(titles))
	for _, t := range titles {
		titleOf[t.ID] = t
	}
	versionOf := make(map[int64]db.Version, len(versions))
	for _, v := range versions {
		versionOf[v.ID] = v
	}
	hasFile := make(map[int64]bool, len(files))
	for _, f := range files {
		if !misfits[f.id] {
			hasFile[f.versionID] = true
		}
	}
	datesOf := make(map[int64][]db.TitleReleaseDate, len(titles))
	for _, rd := range dates {
		datesOf[rd.TitleID] = append(datesOf[rd.TitleID], rd)
	}
	type titleSeason struct {
		titleID, season int64
	}
	epsOf := make(map[int64][]db.Episode, len(titles)/4+1)
	epsBySeason := make(map[titleSeason][]db.Episode, len(states))
	for _, e := range allEps {
		epsOf[e.TitleID] = append(epsOf[e.TitleID], e)
		tsKey := titleSeason{e.TitleID, e.Season}
		epsBySeason[tsKey] = append(epsBySeason[tsKey], e)
	}
	heldBy := heldOf(d.fileEps)
	filed := filedOf(d.firstFiled)
	releasedBy := make(map[int64]map[int64]*time.Time, len(epsOf))
	versionFilled := make(map[int64]bool, len(versions))
	versionFilledSet := make(map[int64]bool, len(versions))

	out := make([]sweepRow, 0, len(states))
	for _, st := range states {
		v, ok := versionOf[st.VersionID]
		if !ok {
			continue
		}
		t := titleOf[v.TitleID]
		if t.Monitored != 1 || (st.Season.Valid == (Kind(t.Kind) == Movie)) {
			continue
		}
		r := sweepRow{
			id: st.ID, versionID: st.VersionID, titleID: v.TitleID,
			nextMissing: optTime(st.NextMissingAt), lastMissing: optTime(st.LastMissingAt),
			nextUpgrade: optTime(st.NextUpgradeAt), lastUpgrade: optTime(st.LastUpgradeAt),
			fresh: st.Fresh == 1 && !st.LastMissingAt.Valid, requestedBy: st.RequestedBy.String,
			failures: int(st.MissingFailures),
		}
		added := parseTime(v.AddedAt)
		if Kind(t.Kind) == Movie {
			u := Unit{Monitored: true, HasFile: hasFile[v.ID], AddedAt: added}
			rel := releaseDatesOf(datesOf[t.ID])
			if u.Released = movieReleased(rel, country, t.ReleaseSeenAt); u.Released != nil {
				r.released = *u.Released
			}
			state, since := StateAt(u, now)
			r.versionFilled = state == Filled
			if state == Wanted {
				r.wanted, r.since = true, *since
			}
			r.dateless = state == Unreleased && awaitingRelease(rel, optTime(t.ReleaseSeenAt), now)
		} else {
			released, ok := releasedBy[t.ID]
			if !ok {
				released = releasedOf(epsOf[t.ID], filed, airClockOf(t))
				releasedBy[t.ID] = released
			}
			season := epsBySeason[titleSeason{t.ID, st.Season.Int64}]
			for _, u := range unitsOf(season, released, heldBy[v.ID], added) {
				if u.Released != nil && !u.Released.After(now) && u.Released.After(r.aired) {
					r.aired = *u.Released
				}
				if state, since := StateAt(u, now); state == Wanted {
					if !r.wanted || since.After(r.since) {
						r.since = *since
					}
					r.wanted = true
					r.wantedEps++
				}
			}
			if !versionFilledSet[v.ID] {
				state, _ := SeriesState(unitsOf(epsOf[t.ID], released, heldBy[v.ID], added), now)
				versionFilled[v.ID] = state == Filled
				versionFilledSet[v.ID] = true
			}
			r.versionFilled = versionFilled[v.ID]
		}
		out = append(out, r)
	}
	return out, nil
}

// recency is how recently the row's content came out: a Movie's release date, a
// Series season's latest aired episode, else when it became Wanted.
func (r sweepRow) recency() time.Time {
	switch {
	case !r.released.IsZero():
		return r.released
	case !r.aired.IsZero():
		return r.aired
	}
	return r.since
}

// dueAt is when a Wanted (or dateless) row is next searched. A Wanted episode
// that appeared after the last search (one just aired) restarts the early
// cadence: the row is searched a day after it became Wanted, whatever was
// scheduled.
func (r sweepRow) dueAt() (time.Time, bool) {
	if !(r.wanted || r.dateless) || r.nextMissing == nil {
		return time.Time{}, false
	}
	at := *r.nextMissing
	if r.lastMissing != nil && r.since.After(*r.lastMissing) {
		if early := r.since.Add(oneDay); early.Before(at) {
			at = early
		}
	}
	return at, true
}

// DueMissing lists the Versions of monitored Titles with something Wanted whose
// next missing search is due at now. The order is the sweep's, for a budget that
// may run out: Versions a Request added first, then the most recently released.
// A Series Version has a search_state row per season and is listed once,
// however many seasons are due.
func (s *Service) DueMissing(ctx context.Context, now time.Time) ([]Due, error) {
	gen, err := s.st.Generation(ctx, dueMissingTables...)
	if err != nil {
		return nil, err
	}
	country := ""
	if s.country != nil {
		country = s.country(ctx)
	}
	c := &s.sweep
	c.mu.Lock()
	if c.dueValid && c.dueGen == gen && c.dueCountry == country && c.dueNow.Equal(now) {
		hit := slices.Clone(c.due)
		c.mu.Unlock()
		return hit, nil
	}
	c.mu.Unlock()

	rows, err := s.sweepRows(ctx, now)
	if err != nil {
		return nil, err
	}
	requested, err := s.requestAdded(ctx)
	if err != nil {
		return nil, err
	}
	type entry struct {
		Due
		released  time.Time
		requested bool
		fresh     bool
		by        string
	}
	// A Series Version's search covers every Wanted episode it has, due season or not.
	episodes := make(map[int64]int, len(rows))
	for _, r := range rows {
		episodes[r.versionID] += r.wantedEps
	}
	found := make([]entry, 0, len(rows))
	index := make(map[int64]int, len(rows))
	for _, r := range rows {
		at, ok := r.dueAt()
		if !ok || at.After(now) {
			continue
		}
		if i, seen := index[r.versionID]; seen {
			if k := r.recency(); k.After(found[i].released) {
				found[i].released = k
			}
			found[i].fresh = found[i].fresh && r.fresh
			if found[i].by == "" {
				found[i].by = r.requestedBy
			}
			continue
		}
		index[r.versionID] = len(found)
		found = append(found, entry{Due{VersionID: r.versionID, TitleID: r.titleID, Episodes: episodes[r.versionID]}, r.recency(), requested[r.versionID], r.fresh, r.requestedBy})
	}
	slices.SortStableFunc(found, func(a, b entry) int {
		if a.requested != b.requested {
			if a.requested {
				return -1
			}
			return 1
		}
		return b.released.Compare(a.released)
	})
	out := make([]Due, len(found))
	for i, f := range found {
		out[i] = f.Due
		out[i].Fresh = f.fresh
		out[i].RequestedBy = f.by
	}
	c.mu.Lock()
	c.dueGen, c.dueCountry, c.dueNow, c.dueValid, c.due = gen, country, now, true, slices.Clone(out)
	c.mu.Unlock()
	return out, nil
}

// requestAdded is the Versions a Request added (requests keeps the link).
func (s *Service) requestAdded(ctx context.Context) (map[int64]bool, error) {
	rows, err := s.st.Read().QueryContext(ctx, `SELECT DISTINCT version_id FROM request_slots WHERE version_id IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// MarkMissingSearched records that a Version was searched for what it is missing
// at `at` and schedules each of its Wanted rows (a Series Version has one per
// season) by the cadence (NextMissing), a dateless Movie's row DatelessEvery later.
// A search that could not finish (failed) is tried again after FailureBackoff of the
// Version's failures in a row, but never later than the row's normal next search;
// a completed search resets the count. A completed search also counts as the
// Version's Upgrade search: its next one is UpgradeEvery away.
func (s *Service) MarkMissingSearched(ctx context.Context, versionID int64, at time.Time, failed bool) error {
	return s.MarkMissingSearchedIn(ctx, versionID, at, failed, nil)
}

// MarkMissingSearchedIn is MarkMissingSearched for a search narrowed to some seasons of a Series
// Version: only their rows count as searched. With no seasons it takes in every row.
func (s *Service) MarkMissingSearchedIn(ctx context.Context, versionID int64, at time.Time, failed bool, seasons []int) error {
	rows, err := s.sweepRows(ctx, at)
	if err != nil {
		return err
	}
	seasonOf, err := s.seasonsOfRows(ctx, versionID)
	if err != nil {
		return err
	}
	q := db.New(s.st.Write())
	for _, r := range rows {
		if r.versionID != versionID || !(r.wanted || r.dateless) {
			continue
		}
		if len(seasons) > 0 {
			if n, ok := seasonOf[r.id]; !ok || !slices.Contains(seasons, n) {
				continue
			}
		}
		next, failures := at.Add(DatelessEvery), 0
		if !r.dateless {
			next = NextMissing(r.recency(), r.since, at)
		}
		if failed {
			failures = r.failures + 1
			next = minTime(next, at.Add(FailureBackoff(failures)))
		}
		if err := q.MarkSearchStateMissing(ctx, db.MarkSearchStateMissingParams{
			LastMissingAt: sql.NullString{String: ts(at), Valid: true}, NextMissingAt: sql.NullString{String: ts(next), Valid: true},
			MissingFailures: int64(failures), ID: r.id,
		}); err != nil {
			return err
		}
		if !failed {
			if err := q.SetSearchStateNextUpgrade(ctx, db.SetSearchStateNextUpgradeParams{
				NextUpgradeAt: sql.NullString{String: ts(at.Add(UpgradeEvery)), Valid: true}, ID: r.id,
			}); err != nil {
				return err
			}
		}
	}
	return nil
}

func minTime(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

// seasonsOfRows maps the search_state row ids of a Series Version to their seasons.
func (s *Service) seasonsOfRows(ctx context.Context, versionID int64) (map[int64]int, error) {
	rows, err := db.New(s.st.Read()).ListSearchStatesOfVersion(ctx, versionID)
	if err != nil {
		return nil, err
	}
	out := map[int64]int{}
	for _, r := range rows {
		if r.Season.Valid {
			out[r.ID] = int(r.Season.Int64)
		}
	}
	return out, nil
}

// DueUpgrades lists the Filled Versions of monitored Titles whose next Upgrade
// search is due at now, the one searched longest ago first (never-searched ones
// first of all). limit > 0 keeps that many.
func (s *Service) DueUpgrades(ctx context.Context, now time.Time, limit int) ([]Due, error) {
	rows, err := s.sweepRows(ctx, now)
	if err != nil {
		return nil, err
	}
	type entry struct {
		Due
		next time.Time
		last *time.Time
	}
	var found []entry
	index := map[int64]int{}
	for _, r := range rows {
		if !r.versionFilled || r.nextUpgrade == nil || r.nextUpgrade.After(now) {
			continue
		}
		if i, seen := index[r.versionID]; seen {
			if r.nextUpgrade.Before(found[i].next) {
				found[i].next = *r.nextUpgrade
			}
			if r.lastUpgrade != nil && (found[i].last == nil || r.lastUpgrade.Before(*found[i].last)) {
				found[i].last = r.lastUpgrade
			}
			continue
		}
		index[r.versionID] = len(found)
		found = append(found, entry{Due{VersionID: r.versionID, TitleID: r.titleID}, *r.nextUpgrade, r.lastUpgrade})
	}
	slices.SortStableFunc(found, func(a, b entry) int {
		switch {
		case a.last == nil && b.last == nil:
			return a.next.Compare(b.next)
		case a.last == nil:
			return -1
		case b.last == nil:
			return 1
		}
		return a.last.Compare(*b.last)
	})
	if limit > 0 && len(found) > limit {
		found = found[:limit]
	}
	out := make([]Due, len(found))
	for i, f := range found {
		out[i] = f.Due
	}
	return out, nil
}

// MarkUpgradeSearched records an Upgrade search of a Version at `at`: the next one
// is UpgradeEvery later, or after RetryAfter when the search could not finish.
func (s *Service) MarkUpgradeSearched(ctx context.Context, versionID int64, at time.Time, failed bool) error {
	next := at.Add(UpgradeEvery)
	if failed {
		next = at.Add(RetryAfter)
	}
	return db.New(s.st.Write()).MarkUpgradeSearched(ctx, db.MarkUpgradeSearchedParams{
		LastUpgradeAt: sql.NullString{String: ts(at), Valid: true}, NextUpgradeAt: sql.NullString{String: ts(next), Valid: true}, VersionID: versionID,
	})
}

// SearchAllWanted makes every Wanted row due now ("Search all Wanted") and
// returns how many Versions that is; the caller kicks the sweep.
func (s *Service) SearchAllWanted(ctx context.Context) (int, error) {
	versions, err := s.searchWanted(ctx, func(int64) bool { return true })
	if err != nil {
		return 0, err
	}
	n := 0
	for _, vs := range versions {
		n += len(vs)
	}
	return n, nil
}

// SearchAfterPause makes due now what the sweep searched while Grabs were
// paused, since `since`, so the next sweep can grab it: every Wanted row and
// every Upgrade search made since then. The caller kicks the sweep.
func (s *Service) SearchAfterPause(ctx context.Context, since time.Time) error {
	if _, err := s.SearchAllWanted(ctx); err != nil {
		return err
	}
	return db.New(s.st.Write()).SetUpgradesDueSince(ctx, db.SetUpgradesDueSinceParams{
		NextUpgradeAt: sql.NullString{String: ts(s.clock()), Valid: true},
		LastUpgradeAt: sql.NullString{String: ts(since), Valid: true},
	})
}

// SearchWanted makes the Wanted rows of the given Titles due now and returns,
// per Title, how many of its Versions that is; a Title with nothing Wanted is
// left out. The caller kicks the sweep.
func (s *Service) SearchWanted(ctx context.Context, titleIDs []int64) (map[int64]int, error) {
	want := make(map[int64]bool, len(titleIDs))
	for _, id := range titleIDs {
		want[id] = true
	}
	versions, err := s.searchWanted(ctx, func(id int64) bool { return want[id] })
	if err != nil {
		return nil, err
	}
	out := make(map[int64]int, len(versions))
	for id, vs := range versions {
		out[id] = len(vs)
	}
	return out, nil
}

// searchWanted makes the Wanted rows of the Titles that pass due now and
// returns the Versions it touched by Title.
func (s *Service) searchWanted(ctx context.Context, title func(int64) bool) (map[int64]map[int64]bool, error) {
	now := s.clock()
	rows, err := s.sweepRows(ctx, now)
	if err != nil {
		return nil, err
	}
	q := db.New(s.st.Write())
	// The sweep that runs the search names whoever asked for it (a person's bulk Search, Search all Wanted).
	var requestedBy sql.NullString
	if t := history.TriggerOf(ctx); t.Kind == history.TriggerPerson || t.Kind == history.TriggerAPIKey {
		requestedBy = sql.NullString{String: t.Key(), Valid: true}
	}
	versions := map[int64]map[int64]bool{}
	for _, r := range rows {
		if !r.wanted || !title(r.titleID) {
			continue
		}
		if err := q.SetSearchStateNextMissing(ctx, db.SetSearchStateNextMissingParams{
			NextMissingAt: sql.NullString{String: ts(now), Valid: true}, RequestedBy: requestedBy, ID: r.id,
		}); err != nil {
			return nil, err
		}
		if versions[r.titleID] == nil {
			versions[r.titleID] = map[int64]bool{}
		}
		versions[r.titleID][r.versionID] = true
	}
	return versions, nil
}

// LongMissingItem is a Version that has been Wanted for more than LongMissingAfter.
type LongMissingItem struct {
	TitleID     int64
	VersionID   int64
	Title       string
	Slot        slot.Slot
	Profile     string
	WantedSince time.Time
}

// LongMissing lists every Long Missing Version, most recently Wanted first.
func (s *Service) LongMissing(ctx context.Context, view View) ([]LongMissingItem, error) {
	rows, err := s.List(ctx, view, Filter{})
	if err != nil {
		return nil, err
	}
	var out []LongMissingItem
	for _, r := range rows {
		for id, sl := range r.Slots {
			if sl != nil && sl.LongMissing && sl.WantedSince != nil {
				out = append(out, LongMissingItem{
					TitleID: r.ID, VersionID: sl.VersionID, Title: r.Title, Slot: id, Profile: sl.Profile, WantedSince: *sl.WantedSince,
				})
			}
		}
	}
	slices.SortStableFunc(out, func(a, b LongMissingItem) int {
		if c := b.WantedSince.Compare(a.WantedSince); c != 0 {
			return c
		}
		return int(a.VersionID - b.VersionID)
	})
	return out, nil
}
