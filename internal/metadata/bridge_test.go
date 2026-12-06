package metadata_test

import (
	"context"
	"errors"
	"testing"

	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/metadata/metadatatest"
)

func newBridge(t *testing.T) *metadata.Bridge {
	t.Helper()
	tmdb := metadatatest.New(t)
	tvdb := metadatatest.NewTVDB(t)
	return &metadata.Bridge{
		Meta: metadata.NewTMDB(metadata.TMDBOptions{BaseURL: tmdb.APIBase(), ImageBase: tmdb.ImageBase(), Keys: metadata.StaticKey(metadatatest.Key)}),
		TVDB: metadata.NewTVDB(metadata.TVDBOptions{BaseURL: tvdb.APIBase(), Keys: metadata.StaticTVDBKey(metadatatest.TVDBKey)}),
	}
}

func TestTheBridgeFindsATVDBIdFromTMDBsOwnIdsThenFromAnIMDbSearch(t *testing.T) {
	b := newBridge(t)
	ctx := context.Background()

	if id, err := metadata.TVDBIDOf(ctx, b.TVDB, metadata.SeriesDetails{TVDBID: 81189}); err != nil || id != 81189 {
		t.Errorf("known id: %d, %v", id, err)
	}
	if id, err := metadata.TVDBIDOf(ctx, b.TVDB, metadata.SeriesDetails{}); err != nil || id != 0 {
		t.Errorf("no ids at all: %d, %v", id, err)
	}
	d, err := b.Meta.Series(ctx, 7001)
	if err != nil {
		t.Fatal(err)
	}
	if id, err := metadata.TVDBIDOf(ctx, b.TVDB, d); err != nil || id != 300001 {
		t.Errorf("IMDb bridge: %d, %v", id, err)
	}
	// Neither a known id nor an IMDb match makes a title search.
	noSearch := searchlessTVDB{b.TVDB}
	if id, err := metadata.TVDBIDOf(ctx, noSearch, metadata.SeriesDetails{TVDBID: 81189, Title: "Breaking Bad", Year: 2008}); err != nil || id != 81189 {
		t.Errorf("known id searched: %d, %v", id, err)
	}
	if id, err := metadata.TVDBIDOf(ctx, noSearch, d); err != nil || id != 300001 {
		t.Errorf("IMDb match searched: %d, %v", id, err)
	}
}

func TestLookupBridgesEverySeriesAndGreysOutWhatIsNotOnTVDB(t *testing.T) {
	b := newBridge(t)

	got, err := b.Lookup(context.Background(), []int{1396, 7001, 9001, 424242})
	if err != nil {
		t.Fatal(err)
	}

	if got[1396].ID != 81189 || got[7001].ID != 300001 {
		t.Errorf("bridged = %+v", got)
	}
	if got[9001].ID != 0 || got[9001].Reason != metadata.ReasonNotOnTVDB {
		t.Errorf("orphan = %+v", got[9001])
	}
	if got[424242].Reason != metadata.ReasonNotOnTVDB {
		t.Errorf("a vanished series is not on TheTVDB: %+v", got[424242])
	}
}

type brokenTVDB struct{ metadata.TVDBProvider }

func (brokenTVDB) SeriesByIMDb(context.Context, string) (int, bool, error) {
	return 0, false, errors.New("TheTVDB is down")
}

func TestATVDBOutageGreysAResultOutInsteadOfFailingTheLookup(t *testing.T) {
	b := newBridge(t)
	b.TVDB = brokenTVDB{b.TVDB}

	got, err := b.Lookup(context.Background(), []int{7001})
	if err != nil {
		t.Fatal(err)
	}
	if got[7001].Reason != metadata.ReasonTVDBUnavailable {
		t.Errorf("bridged = %+v", got[7001])
	}
}

// searchTVDB is a TheTVDB with no IMDb links whose title search finds hits,
// for any query or, with query set, for that one only.
type searchTVDB struct {
	metadata.TVDBProvider
	hits  []metadata.TVDBCandidate
	query string
	err   error
}

func (searchTVDB) SeriesByIMDb(context.Context, string) (int, bool, error) { return 0, false, nil }

func (s searchTVDB) SearchSeries(_ context.Context, query string) ([]metadata.TVDBCandidate, error) {
	if s.query != "" && query != s.query {
		return nil, s.err
	}
	return s.hits, s.err
}

func falscheTochter() metadata.SeriesDetails {
	return metadata.SeriesDetails{TMDBID: 342798, Title: "The Wrong Daughter", OriginalTitle: "Die falsche Tochter", Year: 2026, Country: "DE"}
}

func TestATitleSearchFindsTheOneTVDBSeriesOfTheSameNameYearAndCountry(t *testing.T) {
	tvdb := searchTVDB{hits: []metadata.TVDBCandidate{
		{ID: 401234, Name: "Die Tochter", Year: 2019, Country: "deu"},
		{ID: 485709, Name: "Die Falsche Tochter!", Year: 2026, Country: "deu"},
	}}
	if id, err := metadata.TVDBIDOf(context.Background(), tvdb, falscheTochter()); err != nil || id != 485709 {
		t.Errorf("got %d, %v; want 485709", id, err)
	}
}

func TestATitleSearchNeverGuesses(t *testing.T) {
	right := metadata.TVDBCandidate{ID: 485709, Name: "Die falsche Tochter", Year: 2026, Country: "deu"}
	for _, c := range []struct {
		name string
		hits []metadata.TVDBCandidate
		edit func(*metadata.SeriesDetails)
		want int
	}{
		{"TMDB's English name", []metadata.TVDBCandidate{{ID: 1, Name: "the wrong daughter", Year: 2026}}, nil, 1},
		{"a TheTVDB alias or translation", []metadata.TVDBCandidate{{ID: 2, Name: "Ina", Aliases: []string{"Die falsche Tochter"}, Year: 2025, Country: "deu"}}, nil, 2},
		{"a country only one side names", []metadata.TVDBCandidate{right}, func(d *metadata.SeriesDetails) { d.Country = "" }, 485709},
		{"the same series twice", []metadata.TVDBCandidate{right, right}, nil, 485709},
		{"two series of the name", []metadata.TVDBCandidate{right, {ID: 3, Name: "Die falsche Tochter", Year: 2027, Country: "deu"}}, nil, 0},
		{"a year two off", []metadata.TVDBCandidate{{ID: 4, Name: "Die falsche Tochter", Year: 2024, Country: "deu"}}, nil, 0},
		{"no year on TheTVDB", []metadata.TVDBCandidate{{ID: 5, Name: "Die falsche Tochter", Country: "deu"}}, nil, 0},
		{"no year on TMDB", []metadata.TVDBCandidate{right}, func(d *metadata.SeriesDetails) { d.Year = 0 }, 0},
		{"another country", []metadata.TVDBCandidate{{ID: 6, Name: "Die falsche Tochter", Year: 2026, Country: "aut"}}, nil, 0},
		{"another name", []metadata.TVDBCandidate{{ID: 7, Name: "Die falsche Tochter 2", Year: 2026, Country: "deu"}}, nil, 0},
		{"no hits", nil, nil, 0},
	} {
		t.Run(c.name, func(t *testing.T) {
			d := falscheTochter()
			if c.edit != nil {
				c.edit(&d)
			}
			if id, err := metadata.TVDBIDOf(context.Background(), searchTVDB{hits: c.hits}, d); err != nil || id != c.want {
				t.Errorf("got %d, %v; want %d", id, err, c.want)
			}
		})
	}
}

func TestATitleSearchAlsoAsksByTMDBsNameWhenTheOriginalNameFindsNothing(t *testing.T) {
	tvdb := searchTVDB{query: "The Wrong Daughter", hits: []metadata.TVDBCandidate{{ID: 485709, Name: "The Wrong Daughter", Year: 2026, Country: "deu"}}}
	if id, err := metadata.TVDBIDOf(context.Background(), tvdb, falscheTochter()); err != nil || id != 485709 {
		t.Errorf("got %d, %v; want 485709", id, err)
	}
}

func TestATitleSearchOutageIsAnErrorNotAMissingSeries(t *testing.T) {
	_, err := metadata.TVDBIDOf(context.Background(), searchTVDB{err: errors.New("TheTVDB is down")}, falscheTochter())
	if err == nil {
		t.Fatal("want the outage as an error")
	}
}

func TestLookupFindsASeriesWithoutTVDBOrIMDbIdByTitle(t *testing.T) {
	b := newBridge(t)

	got, err := b.Lookup(context.Background(), []int{342798})
	if err != nil {
		t.Fatal(err)
	}
	if got[342798].ID != 485709 {
		t.Errorf("bridged = %+v", got[342798])
	}
}

type searchlessTVDB struct{ metadata.TVDBProvider }

func (searchlessTVDB) SearchSeries(context.Context, string) ([]metadata.TVDBCandidate, error) {
	return nil, errors.New("TheTVDB is down")
}

func TestATitleSearchOutageGreysAResultOut(t *testing.T) {
	b := newBridge(t)
	b.TVDB = searchlessTVDB{b.TVDB}

	got, err := b.Lookup(context.Background(), []int{342798, 9001})
	if err != nil {
		t.Fatal(err)
	}
	if got[342798].Reason != metadata.ReasonTVDBUnavailable || got[9001].Reason != metadata.ReasonTVDBUnavailable {
		t.Errorf("bridged = %+v", got)
	}
}
