package library

import (
	"context"
	"database/sql"
	"sort"
	"time"

	"github.com/hyprsh/kestrel/internal/library/db"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/slot"
)

// EntryState is where one Version of a Title stands for an Upcoming entry.
// A Grab in flight is live state the SPA reads off the queue, so it is not here.
type EntryState string

// The states of an entry's Version.
const (
	EntryNotOut   EntryState = "not_out"  // nothing to do until it airs or is released
	EntryWanted   EntryState = "wanted"   // out, monitored, and no file yet
	EntryImported EntryState = "imported" // a file fills it
)

// EntrySlot is the state of one of a Title's Versions for one entry. A Title
// with two Versions has two of these.
type EntrySlot struct {
	Slot      slot.Slot
	VersionID int64
	State     EntryState
	// WantedSince is set for a Wanted one; LongMissing says it has been Wanted
	// for more than LongMissingAfter.
	WantedSince *time.Time
	LongMissing bool
	// ParsedRelease is the JSON snapshot of the Release an Imported one's file
	// came from; "" otherwise or when the Import left none.
	ParsedRelease string
}

// Marker is what makes an episode worth a mention.
type Marker string

// The markers of an episode: the Series premiere (S01E01), a season premiere
// (the first episode TheTVDB lists for a season), a season finale (the last one
// it lists) and a Special (season 0).
const (
	SeriesPremiere Marker = "series_premiere"
	SeasonPremiere Marker = "season_premiere"
	SeasonFinale   Marker = "season_finale"
	Special        Marker = "special"
)

// TypedDate is one of a Movie's release dates.
type TypedDate struct {
	Type ReleaseType
	Date time.Time
}

// UpcomingEntry is one line of the timeline: a monitored episode airing, or
// one typed release date of a monitored Movie, with where each of the Title's
// Versions stands.
type UpcomingEntry struct {
	Date      time.Time // midnight UTC of the day
	Kind      Kind
	TitleID   int64
	Title     string
	Year      int // 0 when unknown
	HasPoster bool
	Network   string // a Series' network; "" when unknown
	// Monitored says whether the entry's episode (or Movie) is monitored. Only an Agenda
	// asked for the unmonitored ones lists entries where it is false.
	Monitored bool
	// Overview is the episode's synopsis, else the Title's; "" when none.
	Overview string
	// Slots has one entry per Version of the Title, Standard first.
	Slots []EntrySlot

	// Movies.
	ReleaseType ReleaseType
	// SearchableFrom is the day the Movie becomes searchable in the release-date
	// country; zero when no date is known. Released says that day has come.
	SearchableFrom time.Time
	Released       bool
	// Searchable marks the release that makes the Movie searchable: its digital
	// or physical date on SearchableFrom.
	Searchable bool
	// Dates are all the Movie's typed release dates in that country, earliest first.
	Dates []TypedDate

	// Episodes.
	EpisodeID       int64
	Season, Episode int
	EpisodeName     string
	// AirAt is when the episode airs, known when the Series has an air time.
	AirAt   *time.Time
	Markers []Marker
}

// UndatedReason is why an Upcoming Title has no date.
type UndatedReason string

// What a Title with something expected but no date is waiting for.
const (
	NoAirDate     UndatedReason = "no_air_date"     // monitored episodes TheTVDB gives no air date
	NoReleaseDate UndatedReason = "no_release_date" // a Movie with no release date anywhere
	Announced     UndatedReason = "announced"       // a Series TheTVDB marks `upcoming`
)

// UndatedEntry is a monitored Title with something expected but no date yet.
type UndatedEntry struct {
	Kind      Kind
	TitleID   int64
	Title     string
	Year      int
	HasPoster bool
	Network   string
	Reason    UndatedReason
	// Episodes is how many monitored episodes have no air date (NoAirDate only).
	Episodes int
	Slots    []EntrySlot
}

// Agenda is what Upcoming lists for a window: the dated entries, and the
// Titles with no date yet, which do not depend on the window.
type Agenda struct {
	Entries []UpcomingEntry
	Undated []UndatedEntry
}

var movieReleases = []struct {
	typ   ReleaseType
	types []metadata.ReleaseType
}{
	{TheatricalRelease, []metadata.ReleaseType{metadata.TheatricalLimited, metadata.Theatrical}},
	{DigitalRelease, []metadata.ReleaseType{metadata.Digital}},
	{PhysicalRelease, []metadata.ReleaseType{metadata.Physical}},
}

// Upcoming is the agenda for the days from..to, both included (Settled 18):
// monitored episodes airing then, and each monitored Movie's theatrical,
// digital and physical dates in the release-date country (with the usual
// fallback) that fall then, each with where every Version of the Title stands.
// A Movie date that is today or later is listed only while a Version holds no
// file; an earlier one stays once the Movie is filled, as does an episode.
// Oldest first. Undated lists the monitored Titles with something expected but
// no date yet.
func (s *Service) Upcoming(ctx context.Context, view View, from, to time.Time) (Agenda, error) {
	return s.UpcomingWith(ctx, view, from, to, UpcomingOptions{})
}

// UpcomingOptions widens what Upcoming lists.
type UpcomingOptions struct {
	// Unmonitored also lists the unmonitored episodes and Movies (a Series or Movie that is not monitored, and the
	// unmonitored episodes of one that is) in the window, each marked Monitored false. They never reach Undated.
	Unmonitored bool
}

// AgendaData holds the title-level tables Upcoming builds from across windows.
// Episodes, season bounds, and file links are queried per window so opening
// Upcoming on a large library never scans tens of thousands of historical episodes.
type AgendaData struct {
	titles      []db.Title
	titleByID   map[int64]db.Title
	versions    map[int64][]db.Version
	hasFile     map[int64]bool
	dates       map[int64][]db.TitleReleaseDate
	noDateByID  map[int64][]db.Episode
	noDateHeld  heldMap
	noDateFiled map[int64]time.Time
	noDateRel   map[int64]map[int64]*time.Time
}

// LoadAgenda reads the title-level tables Upcoming builds from.
func (s *Service) LoadAgenda(ctx context.Context) (*AgendaData, error) {
	q := db.New(s.st.Read())
	titles, err := q.ListTitles(ctx)
	if err != nil {
		return nil, err
	}
	versions, err := q.ListVersions(ctx)
	if err != nil {
		return nil, err
	}
	filledMovies, err := q.ListMovieFilledVersions(ctx)
	if err != nil {
		return nil, err
	}
	dates, err := q.ListAllReleaseDates(ctx)
	if err != nil {
		return nil, err
	}
	undatedEps, err := q.ListUndatedEpisodes(ctx)
	if err != nil {
		return nil, err
	}
	d := &AgendaData{
		titles:     titles,
		titleByID:  make(map[int64]db.Title, len(titles)),
		versions:   make(map[int64][]db.Version, len(titles)),
		hasFile:    make(map[int64]bool, len(filledMovies)),
		dates:      make(map[int64][]db.TitleReleaseDate, len(titles)),
		noDateByID: map[int64][]db.Episode{},
	}
	for _, t := range titles {
		d.titleByID[t.ID] = t
	}
	for _, vid := range filledMovies {
		d.hasFile[vid] = true
	}
	for _, v := range versions {
		d.versions[v.TitleID] = append(d.versions[v.TitleID], v)
	}
	for _, r := range dates {
		d.dates[r.TitleID] = append(d.dates[r.TitleID], r)
	}
	if len(undatedEps) > 0 {
		var noDateTitles []int64
		seen := map[int64]bool{}
		for _, e := range undatedEps {
			if parseDate(e.AirDate) != nil {
				continue
			}
			d.noDateByID[e.TitleID] = append(d.noDateByID[e.TitleID], e)
			if !seen[e.TitleID] {
				seen[e.TitleID] = true
				noDateTitles = append(noDateTitles, e.TitleID)
			}
		}
		if len(noDateTitles) > 0 {
			allEps, err := q.ListEpisodesOfTitlesForList(ctx, noDateTitles)
			if err != nil {
				return nil, err
			}
			fes, err := q.ListFileEpisodesOfTitles(ctx, noDateTitles)
			if err != nil {
				return nil, err
			}
			ffs, err := q.ListFirstFiledOfTitles(ctx, noDateTitles)
			if err != nil {
				return nil, err
			}
			fe := make([]fileEp, len(fes))
			for i, r := range fes {
				fe[i] = fileEp{r.VersionID, r.EpisodeID, r.Score}
			}
			d.noDateHeld = heldOf(fe)
			ffRows := make([]db.ListFirstFiledRow, len(ffs))
			for i, r := range ffs {
				ffRows[i] = db.ListFirstFiledRow(r)
			}
			d.noDateFiled = filedOf(ffRows)
			epsByTitle := make(map[int64][]db.Episode, len(noDateTitles))
			for _, e := range allEps {
				epsByTitle[e.TitleID] = append(epsByTitle[e.TitleID], db.Episode(e))
			}
			d.noDateRel = make(map[int64]map[int64]*time.Time, len(noDateTitles))
			for _, tid := range noDateTitles {
				d.noDateRel[tid] = releasedOf(epsByTitle[tid], d.noDateFiled, airClockOf(d.titleByID[tid]))
			}
		}
	}
	return d, nil
}

// UpcomingWith is Upcoming with the options.
func (s *Service) UpcomingWith(ctx context.Context, view View, from, to time.Time, opts UpcomingOptions) (Agenda, error) {
	data, err := s.LoadAgenda(ctx)
	if err != nil {
		return Agenda{}, err
	}
	return s.UpcomingFrom(ctx, data, view, from, to, opts)
}

func episodeMarkers(e db.Episode, first, last map[int64]int64) []Marker {
	if e.PlaceholderAt.Valid {
		return nil
	}
	var ms []Marker
	switch {
	case e.Season == 0:
		ms = append(ms, Special)
	case e.Season == 1 && e.Number == first[1]:
		ms = append(ms, SeriesPremiere)
	case e.Number == first[e.Season]:
		ms = append(ms, SeasonPremiere)
	}
	if e.Season > 0 && e.Number == last[e.Season] && last[e.Season] != first[e.Season] {
		ms = append(ms, SeasonFinale)
	}
	return ms
}

// UpcomingFrom is UpcomingWith over tables already loaded.
func (s *Service) UpcomingFrom(ctx context.Context, data *AgendaData, view View, from, to time.Time, opts UpcomingOptions) (Agenda, error) {
	from, to = dayOf(from), dayOf(to)
	today := dayOf(view.Now)
	q := db.New(s.st.Read())
	titles, hasFile, versionsOf, datesOf := data.titles, data.hasFile, data.versions, data.dates

	// Query only the episodes airing in [from, to], plus season bounds and file links for just those episodes.
	windowEps, err := q.ListEpisodesInWindow(ctx, db.ListEpisodesInWindowParams{
		FromDate: sql.NullString{String: from.Format("2006-01-02"), Valid: true},
		ToDate:   sql.NullString{String: to.Format("2006-01-02"), Valid: true},
	})
	if err != nil {
		return Agenda{}, err
	}
	type veKey struct{ versionID, episodeID int64 }
	epRel := map[veKey]string{}
	epHeld := map[veKey]bool{}
	epFiled := map[int64]time.Time{}
	seasonFirst := map[int64]map[int64]int64{}
	seasonLast := map[int64]map[int64]int64{}

	var filteredEps []db.Episode
	if len(windowEps) > 0 {
		var winTitles []int64
		seenTitle := map[int64]bool{}
		var winEpIDs []int64
		for _, e := range windowEps {
			t, ok := data.titleByID[e.TitleID]
			if !ok {
				continue
			}
			titleMonitored := t.Monitored == 1
			if !titleMonitored && !opts.Unmonitored {
				continue
			}
			monitored := titleMonitored && e.Monitored == 1
			if !monitored && !opts.Unmonitored {
				continue
			}
			if parseDate(e.AirDate) == nil {
				continue
			}
			filteredEps = append(filteredEps, e)
			winEpIDs = append(winEpIDs, e.ID)
			if !seenTitle[e.TitleID] {
				seenTitle[e.TitleID] = true
				winTitles = append(winTitles, e.TitleID)
			}
		}
		const chunk = 500
		for start := 0; start < len(winTitles); start += chunk {
			bounds, err := q.ListSeasonBoundsOfTitles(ctx, winTitles[start:min(start+chunk, len(winTitles))])
			if err != nil {
				return Agenda{}, err
			}
			for _, b := range bounds {
				if seasonFirst[b.TitleID] == nil {
					seasonFirst[b.TitleID] = map[int64]int64{}
					seasonLast[b.TitleID] = map[int64]int64{}
				}
				seasonFirst[b.TitleID][b.Season] = b.FirstNum
				seasonLast[b.TitleID][b.Season] = b.LastNum
			}
		}
		for start := 0; start < len(winEpIDs); start += chunk {
			sl := winEpIDs[start:min(start+chunk, len(winEpIDs))]
			rels, err := q.ListFileEpisodeReleasesOfEpisodes(ctx, sl)
			if err != nil {
				return Agenda{}, err
			}
			for _, r := range rels {
				k := veKey{r.VersionID, r.EpisodeID}
				epHeld[k] = true
				epRel[k] = r.ParsedRelease.String
			}
			ffs, err := q.ListFirstFiledOfEpisodes(ctx, sl)
			if err != nil {
				return Agenda{}, err
			}
			for _, f := range ffs {
				epFiled[f.EpisodeID] = parseTime(f.ImportedAt)
			}
		}
	}

	slotOfState := func(v db.Version, st State, since *time.Time, long bool) EntrySlot {
		es := EntrySlot{Slot: slotOf(v.Slot), VersionID: v.ID, State: EntryNotOut}
		switch st {
		case Filled:
			es.State = EntryImported
		case Wanted:
			es.State, es.WantedSince, es.LongMissing = EntryWanted, since, long
		}
		return es
	}

	var movieNeedVersions []int64
	movieNeedSeen := map[int64]bool{}

	var out Agenda
	for _, t := range titles {
		titleMonitored := t.Monitored == 1
		if !titleMonitored && !opts.Unmonitored {
			continue
		}
		base := UpcomingEntry{
			Monitored: titleMonitored,
			Kind:      Kind(t.Kind), TitleID: t.ID, Title: t.Title, Year: int(t.Year.Int64),
			HasPoster: t.PosterPath.String != "", Network: t.Network, Overview: t.Overview,
		}
		undated := UndatedEntry{
			Kind: base.Kind, TitleID: t.ID, Title: t.Title, Year: base.Year, HasPoster: base.HasPoster, Network: t.Network,
		}
		vs := versionsOf[t.ID]
		if base.Kind == Movie {
			rel := releaseDatesOf(datesOf[t.ID])
			movieSlots := func(trackImported bool) []EntrySlot {
				slots := make([]EntrySlot, 0, len(vs))
				for _, v := range vs {
					u := Unit{Monitored: titleMonitored, HasFile: hasFile[v.ID], AddedAt: parseTime(v.AddedAt), Released: movieReleased(rel, view.Country, t.ReleaseSeenAt)}
					st, since := StateAt(u, view.Now)
					es := slotOfState(v, st, since, IsLongMissing(u, view.Now))
					if trackImported && es.State == EntryImported && !movieNeedSeen[v.ID] {
						movieNeedSeen[v.ID] = true
						movieNeedVersions = append(movieNeedVersions, v.ID)
					}
					slots = append(slots, es)
				}
				return slots
			}
			unfilled := false
			for _, v := range vs {
				unfilled = unfilled || !hasFile[v.ID]
			}
			if _, dated := rel.Released(""); !dated && unfilled {
				if !titleMonitored {
					continue
				}
				undated.Reason, undated.Slots = NoReleaseDate, movieSlots(true)
				out.Undated = append(out.Undated, undated)
				continue
			}
			scope := rel.ScopeFor(view.Country)
			var searchable time.Time
			released := false
			if at, ok := rel.Released(view.Country); ok {
				searchable, released = dayOf(at), !at.After(view.Now)
			}
			typed := map[ReleaseType]time.Time{}
			var all []TypedDate
			for _, r := range movieReleases {
				var best time.Time
				found := false
				for _, ty := range r.types {
					if d, ok := scope.Date(ty, view.Country); ok && (!found || d.Before(best)) {
						best, found = d, true
					}
				}
				if found {
					typed[r.typ] = dayOf(best)
					all = append(all, TypedDate{Type: r.typ, Date: dayOf(best)})
				}
			}
			sort.SliceStable(all, func(i, j int) bool { return all[i].Date.Before(all[j].Date) })
			for _, r := range movieReleases {
				day, found := typed[r.typ]
				if !found || day.Before(from) || day.After(to) || (!day.Before(today) && !unfilled) {
					continue
				}
				e := base
				e.Date, e.ReleaseType, e.SearchableFrom, e.Released, e.Dates = day, r.typ, searchable, released, all
				e.Searchable = r.typ != TheatricalRelease && !searchable.IsZero() && day.Equal(searchable)
				e.Slots = movieSlots(true)
				out.Entries = append(out.Entries, e)
			}
			continue
		}

		// A Series: emit Undated entry if it has monitored undated episodes or is announced.
		if !titleMonitored {
			continue
		}
		var noDate []db.Episode
		for _, e := range data.noDateByID[t.ID] {
			if e.Monitored == 1 {
				noDate = append(noDate, e)
			}
		}
		switch {
		case len(noDate) > 0:
			relMap := data.noDateRel[t.ID]
			undated.Reason, undated.Episodes = NoAirDate, len(noDate)
			for _, v := range vs {
				units := make([]Unit, 0, len(noDate))
				for _, e := range noDate {
					_, held := data.noDateHeld[v.ID][e.ID]
					units = append(units, Unit{Monitored: true, HasFile: held, AddedAt: parseTime(v.AddedAt), Released: relMap[e.ID]})
				}
				st, since := SeriesState(units, view.Now)
				undated.Slots = append(undated.Slots, slotOfState(v, st, since, anyLongMissing(units, view.Now)))
			}
			out.Undated = append(out.Undated, undated)
		case t.TvdbStatus == "upcoming":
			undated.Reason = Announced
			for _, v := range vs {
				undated.Slots = append(undated.Slots, slotOfState(v, Unreleased, nil, false))
			}
			out.Undated = append(out.Undated, undated)
		}
	}

	// Build dated episode entries from the window-scoped episodes.
	clockCache := make(map[int64]airClock, len(seasonFirst))
	for _, e := range filteredEps {
		t := data.titleByID[e.TitleID]
		clock, ok := clockCache[t.ID]
		if !ok {
			clock = airClockOf(t)
			clockCache[t.ID] = clock
		}
		day := parseDate(e.AirDate)
		monitored := t.Monitored == 1 && e.Monitored == 1
		ent := UpcomingEntry{
			Monitored: monitored,
			Kind:      Series, TitleID: t.ID, Title: t.Title, Year: int(t.Year.Int64),
			HasPoster: t.PosterPath.String != "", Network: t.Network, Overview: t.Overview,
			Date: *day, Released: true,
			EpisodeID: e.ID, Season: int(e.Season), Episode: int(e.Number), EpisodeName: e.Name,
		}
		if e.Overview != "" {
			ent.Overview = e.Overview
		}
		if clock.known() {
			at := clock.moment(*day)
			ent.AirAt = &at
		}
		ent.Markers = episodeMarkers(e, seasonFirst[t.ID], seasonLast[t.ID])
		rel := ownRelease(e, clock)
		if f, ok := epFiled[e.ID]; ok {
			rel = earliest(rel, &f)
		}
		vs := versionsOf[t.ID]
		ent.Slots = make([]EntrySlot, 0, len(vs))
		for _, v := range vs {
			k := veKey{v.ID, e.ID}
			u := Unit{Monitored: monitored, HasFile: epHeld[k], AddedAt: parseTime(v.AddedAt), Released: rel}
			st, since := StateAt(u, view.Now)
			es := slotOfState(v, st, since, IsLongMissing(u, view.Now))
			if es.State == EntryImported {
				es.ParsedRelease = epRel[k]
			}
			ent.Slots = append(ent.Slots, es)
		}
		out.Entries = append(out.Entries, ent)
	}

	// Bulk-fetch parsed_release for only the Imported Movie entries that landed in this window.
	if len(movieNeedVersions) > 0 {
		movieRel := make(map[int64]string, len(movieNeedVersions))
		const chunk = 500
		for start := 0; start < len(movieNeedVersions); start += chunk {
			rows, err := q.ListVersionFileReleasesOfVersions(ctx, movieNeedVersions[start:min(start+chunk, len(movieNeedVersions))])
			if err != nil {
				return Agenda{}, err
			}
			for _, r := range rows {
				if _, exists := movieRel[r.VersionID]; !exists {
					movieRel[r.VersionID] = r.ParsedRelease.String
				}
			}
		}
		for i := range out.Entries {
			if out.Entries[i].Kind != Movie {
				continue
			}
			for j := range out.Entries[i].Slots {
				if out.Entries[i].Slots[j].State == EntryImported {
					out.Entries[i].Slots[j].ParsedRelease = movieRel[out.Entries[i].Slots[j].VersionID]
				}
			}
		}
		for i := range out.Undated {
			if out.Undated[i].Kind != Movie {
				continue
			}
			for j := range out.Undated[i].Slots {
				if out.Undated[i].Slots[j].State == EntryImported {
					out.Undated[i].Slots[j].ParsedRelease = movieRel[out.Undated[i].Slots[j].VersionID]
				}
			}
		}
	}

	sort.SliceStable(out.Entries, func(i, j int) bool {
		a, b := out.Entries[i], out.Entries[j]
		if !a.Date.Equal(b.Date) {
			return a.Date.Before(b.Date)
		}
		if a.Title != b.Title {
			return a.Title < b.Title
		}
		if a.Season != b.Season {
			return a.Season < b.Season
		}
		return a.Episode < b.Episode
	})
	sort.SliceStable(out.Undated, func(i, j int) bool { return out.Undated[i].Title < out.Undated[j].Title })
	return out, nil
}
