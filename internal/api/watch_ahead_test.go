package api_test

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/app"
	"github.com/hyprsh/kestrel/internal/jobs"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/metadata/metadatatest"
	"github.com/hyprsh/kestrel/internal/plugin"
	mediaserver "github.com/hyprsh/kestrel/internal/plugin/mediaserver/v1"
	"github.com/hyprsh/kestrel/internal/plugin/mediaserver/v1/fake"
)

// siloPlayed is a fake Silo media server with recorded episode plays for Watch-ahead tests.
type siloPlayed struct {
	*fake.Server
	mu    sync.Mutex
	plays []mediaserver.Play
}

var _ mediaserver.PlayHistory = (*siloPlayed)(nil)

func (s *siloPlayed) Describe() plugin.Manifest {
	m := fake.New("").Describe()
	m.ID = "silo"
	return m
}

func (s *siloPlayed) play(at time.Time, season, episode int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.plays = append(s.plays, mediaserver.Play{ViewedAt: at, ShowKey: "show-456", Season: season, Episode: episode})
}

func (s *siloPlayed) Plays(_ context.Context, _ plugin.Connection, since time.Time) (mediaserver.Plays, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out mediaserver.Plays
	for _, p := range s.plays {
		if !p.ViewedAt.Before(since) {
			out.Items = append(out.Items, p)
			if p.ViewedAt.After(out.Through) {
				out.Through = p.ViewedAt
			}
		}
	}
	return out, nil
}

func (*siloPlayed) ShowGuids(_ context.Context, _ plugin.Connection, _ string) ([]string, error) {
	return []string{"tvdb://81189"}, nil
}

func siloWatchAheadInstance(t *testing.T, on bool) (*instance, library, *siloPlayed) {
	t.Helper()
	tmdb, tvdb := metadatatest.New(t), metadatatest.NewTVDB(t)
	data, config := t.TempDir(), t.TempDir()
	plays := &siloPlayed{Server: fake.New(siloToken)}
	in := newInstance(t, "", func(o *app.Options) {
		o.DataDir, o.ConfigDir = data, config
		o.Metadata = metadata.NewTMDB(metadata.TMDBOptions{BaseURL: tmdb.APIBase(), ImageBase: tmdb.ImageBase(), Keys: metadata.StaticKey(metadatatest.Key)})
		o.TVDB = metadata.NewTVDB(metadata.TVDBOptions{BaseURL: tvdb.APIBase(), Keys: metadata.StaticTVDBKey(metadatatest.TVDBKey)})
		o.Posters = metadata.NewPosters(metadata.PostersOptions{ConfigDir: config, ImageBase: tmdb.ImageBase()})
		o.Plugins = plugin.NewRegistry()
		if err := o.Plugins.Register(mediaserver.Contract, plays); err != nil {
			t.Fatal(err)
		}
	})
	b := in.setUp()
	mkdirs(t, data+"/media/movies", data+"/media/tv")
	b.valid("PATCH", "/settings", fmt.Sprintf(`{"root_folders":{"movies":[%q],"series":[%q]}}`, data+"/media/movies", data+"/media/tv"))
	addMediaInstance(t, b, "silo", "Silo", siloToken)
	putSilo(t, b, fmt.Sprintf(`{"watch_ahead":%t,"instance":"Silo"}`, on))
	return in, library{browser: b, tmdb: tmdb, tvdb: tvdb, config: config, data: data}, plays
}

func seasonsOf(t *testing.T, l library, id int64) (monitored []int) {
	t.Helper()
	title := decode[seriesTitleJSON](t, l.valid("GET", fmt.Sprintf("/titles/%d", id), ""))
	for _, se := range title.Seasons {
		if se.Monitored {
			monitored = append(monitored, se.Number)
		}
	}
	return monitored
}

func TestAWatchAheadRequestAsksForSeasonOneAndTheNextOnceTwoEpisodesWerePlayed(t *testing.T) {
	t.Parallel()
	in, l, plays := siloWatchAheadInstance(t, true)

	body := `{"source":"silo","source_request_id":"s-1","requester":{"id":"1","name":"anna"},"title":{"kind":"series","tmdb_id":1396},"slots":[{"slot":"standard"}]}`
	req := decode[requestJSON](t, l.valid("POST", "/requests", body))
	if !reflect.DeepEqual(req.Seasons, []int{1}) || req.TitleID == nil {
		t.Fatalf("request = %+v, want season 1 alone", req)
	}
	if got := seasonsOf(t, l, *req.TitleID); !reflect.DeepEqual(got, []int{1}) {
		t.Fatalf("monitored seasons = %v, want 1", got)
	}

	pass := func() {
		t.Helper()
		if err := in.app.Jobs.Pass(context.Background(), jobs.WatchAhead); err != nil {
			t.Fatal(err)
		}
	}
	plays.play(in.clock.Now().Add(time.Minute), 1, 1)
	pass()
	if got := decode[requestJSON](t, l.valid("GET", fmt.Sprintf("/requests/%d", req.ID), "")); !reflect.DeepEqual(got.Seasons, []int{1}) {
		t.Fatalf("seasons after one episode = %v", got.Seasons)
	}
	in.clock.Advance(time.Hour)
	plays.play(in.clock.Now(), 1, 2)
	pass()
	pass() // a second pass changes nothing

	got := decode[requestJSON](t, l.valid("GET", fmt.Sprintf("/requests/%d", req.ID), ""))
	if !reflect.DeepEqual(got.Seasons, []int{1, 2}) {
		t.Fatalf("seasons after two episodes = %v, want 1 and 2", got.Seasons)
	}
	if m := seasonsOf(t, l, *req.TitleID); !reflect.DeepEqual(m, []int{1, 2}) {
		t.Errorf("monitored seasons = %v, want 1 and 2", m)
	}
	events := l.valid("GET", "/events", "").Body
	if strings.Count(events, "Watch-ahead added season 2") != 1 {
		t.Errorf("the Log does not say once that Watch-ahead added season 2: %s", events)
	}
}

func TestAWatchAheadRequestIsTheWholeSeriesWhileTheSwitchIsOff(t *testing.T) {
	t.Parallel()
	in, l, plays := siloWatchAheadInstance(t, false)

	body := `{"source":"silo","source_request_id":"s-1","requester":{"id":"1","name":"anna"},"title":{"kind":"series","tmdb_id":1396},"slots":[{"slot":"standard"}]}`
	req := decode[requestJSON](t, l.valid("POST", "/requests", body))
	if len(req.Seasons) != 0 {
		t.Fatalf("seasons = %v, want the whole Series", req.Seasons)
	}
	whole := seasonsOf(t, l, *req.TitleID)
	plays.play(in.clock.Now().Add(time.Minute), 1, 1)
	plays.play(in.clock.Now().Add(2*time.Minute), 1, 2)
	if err := in.app.Jobs.Pass(context.Background(), jobs.WatchAhead); err != nil {
		t.Fatal(err)
	}
	if got := seasonsOf(t, l, *req.TitleID); !reflect.DeepEqual(got, whole) {
		t.Errorf("monitored seasons = %v, want %v untouched", got, whole)
	}
}

func TestASeriesRequestFromASourceTakesItsWatchAheadDefaultAndTheRequestMayOverrideIt(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name, source, watchAhead string
		siloOn                   bool
		wantSeasons              []int
	}{
		{"Silo, switch on", "silo", "", true, []int{1}},
		{"Silo, switch off", "silo", "", false, nil},
		{"Silo, switch on, asked for the whole Series", "silo", `,"watch_ahead":false`, true, nil},
		{"Silo, switch on, null", "silo", `,"watch_ahead":null`, true, []int{1}},
		{"Silo, switch off, asked for Watch-ahead", "silo", `,"watch_ahead":true`, false, []int{1}},
		{"another source, Silo switch on", "seerr", "", true, nil},
		{"another source, asked for Watch-ahead", "seerr", `,"watch_ahead":true`, false, []int{1}},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			_, l, _ := siloWatchAheadInstance(t, c.siloOn)
			body := `{"source":"` + c.source + `","source_request_id":"s-1","requester":{"id":"1","name":"kim"},"title":{"kind":"series","tmdb_id":1396},"slots":[{"slot":"standard"}]` + c.watchAhead + `}`
			req := decode[requestJSON](t, l.valid("POST", "/requests", body))
			if !reflect.DeepEqual(req.Seasons, c.wantSeasons) && (len(req.Seasons) != 0 || len(c.wantSeasons) != 0) {
				t.Errorf("seasons = %v, want %v", req.Seasons, c.wantSeasons)
			}
		})
	}
}

func TestASilosWatchAheadRequestNamingSeasonsAsksForThem(t *testing.T) {
	t.Parallel()
	_, l, _ := siloWatchAheadInstance(t, true)
	body := `{"source":"silo","source_request_id":"s-1","requester":{"id":"1","name":"kim"},"title":{"kind":"series","tmdb_id":1396},"slots":[{"slot":"standard"}],"seasons":[2],"watch_ahead":true}`
	if req := decode[requestJSON](t, l.valid("POST", "/requests", body)); !reflect.DeepEqual(req.Seasons, []int{2}) {
		t.Errorf("seasons = %v, want the season asked for", req.Seasons)
	}
}
