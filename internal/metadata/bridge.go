package metadata

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"sync"

	"golang.org/x/text/language"
)

// Reasons a Series has no TheTVDB id, for the lookup's `not_addable_reason`.
const (
	ReasonNotOnTVDB       = "not_on_tvdb"
	ReasonTVDBUnavailable = "tvdb_unavailable"
)

// Bridged is a TMDB series' TheTVDB id, or why it has none.
type Bridged struct {
	ID     int
	Reason string
}

// Bridge maps TMDB series to TheTVDB ones, which is where Series episodes
// come from, the way TVDBIDOf does.
type Bridge struct {
	Meta Provider
	TVDB TVDBProvider
	Log  *slog.Logger
}

// TVDBIDOf is the TheTVDB id of a TMDB series: its TVDBID if TMDB (or the
// caller) knows it, else the remote-id search by its IMDb id, else the one
// TheTVDB series a title search by its original name and its name finds with
// the same name, year and country (see titleMatch). 0 means Kestrel could not find it on TheTVDB.
func TVDBIDOf(ctx context.Context, tvdb TVDBProvider, d SeriesDetails) (int, error) {
	if d.TVDBID != 0 {
		return d.TVDBID, nil
	}
	if d.IMDbID != "" {
		id, ok, err := tvdb.SeriesByIMDb(ctx, d.IMDbID)
		if err != nil || ok {
			return id, err
		}
	}
	var hits []TVDBCandidate
	for i, query := range []string{d.OriginalTitle, d.Title} {
		if query == "" || i == 1 && query == d.OriginalTitle {
			continue
		}
		found, err := tvdb.SearchSeries(ctx, query)
		if err != nil {
			return 0, err
		}
		hits = append(hits, found...)
	}
	return titleMatch(d, hits), nil
}

// titleMatch is the id of the only candidate that has one of the series'
// names (its TheTVDB name or an alias or translation equals TMDB's name or
// original name, ignoring case, accents and punctuation), first aired within
// a year of it (both years known) and, when both name one, comes from the
// same country. None or
// several such candidates is 0: Kestrel never guesses.
func titleMatch(d SeriesDetails, hits []TVDBCandidate) int {
	names := map[string]bool{}
	for _, n := range []string{d.Title, d.OriginalTitle} {
		if f := fold(n); f != "" {
			names[f] = true
		}
	}
	found := 0
	for _, c := range hits {
		if c.ID == found || c.Year == 0 || c.Year < d.Year-1 || c.Year > d.Year+1 || !sameCountry(d.Country, c.Country) {
			continue
		}
		if !names[fold(c.Name)] && !slices.ContainsFunc(c.Aliases, func(a string) bool { return names[fold(a)] }) {
			continue
		}
		if found != 0 {
			return 0
		}
		found = c.ID
	}
	return found
}

// sameCountry compares ISO 3166 codes of either length ("DE", "deu"); a
// country missing on either side, or one that is no code, does not differ.
func sameCountry(a, b string) bool {
	ra, errA := language.ParseRegion(a)
	rb, errB := language.ParseRegion(b)
	return errA != nil || errB != nil || ra == rb
}

// Lookup bridges every series of a search in parallel. A TMDB series that has
// vanished is not on TheTVDB; a TheTVDB outage greys the result out instead
// of failing the search. Any other TMDB error fails the lookup.
func (b *Bridge) Lookup(ctx context.Context, tmdbIDs []int) (map[int]Bridged, error) {
	out := map[int]Bridged{}
	var (
		mu       sync.Mutex
		wg       sync.WaitGroup
		firstErr error
		sem      = make(chan struct{}, 8)
	)
	for _, id := range tmdbIDs {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			var br Bridged
			var d SeriesDetails
			ext, err := b.Meta.SeriesExternalIDs(ctx, id)
			if err == nil {
				d.TVDBID = ext.TVDBID
				if d.TVDBID == 0 {
					// The IMDb id and title search need the names, year and country.
					d, err = b.Meta.Series(ctx, id)
				}
			}
			var me *Error
			switch {
			case errors.As(err, &me) && me.Code == CodeNotFound:
				br, err = Bridged{Reason: ReasonNotOnTVDB}, nil
			case err == nil:
				var tvdbID int
				if tvdbID, err = TVDBIDOf(ctx, b.TVDB, d); err != nil {
					b.warn("TheTVDB lookup failed", id, err)
					br, err = Bridged{Reason: ReasonTVDBUnavailable}, nil
				} else if tvdbID == 0 {
					br = Bridged{Reason: ReasonNotOnTVDB}
				} else {
					br = Bridged{ID: tvdbID}
				}
			}
			mu.Lock()
			defer mu.Unlock()
			if err != nil && firstErr == nil {
				firstErr = err
			}
			out[id] = br
		}()
	}
	wg.Wait()
	return out, firstErr
}

func (b *Bridge) warn(msg string, tmdbID int, err error) {
	log := b.Log
	if log == nil {
		log = slog.Default()
	}
	log.Warn(msg, "tmdb_id", tmdbID, "err", err)
}
