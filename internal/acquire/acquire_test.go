package acquire_test

import (
	"context"
	"errors"
	"github.com/hyprsh/kestrel/internal/slot"
	"github.com/hyprsh/kestrel/internal/slot/slots"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/downloads"
	"github.com/hyprsh/kestrel/internal/indexers"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/metadata"
	"github.com/hyprsh/kestrel/internal/plugin"
	downloadclient "github.com/hyprsh/kestrel/internal/plugin/downloadclient/v1"
	dcfake "github.com/hyprsh/kestrel/internal/plugin/downloadclient/v1/fake"
	indexer "github.com/hyprsh/kestrel/internal/plugin/indexer/v1"
	ixfake "github.com/hyprsh/kestrel/internal/plugin/indexer/v1/fake"
	"github.com/hyprsh/kestrel/internal/plugin/instances"
	"github.com/hyprsh/kestrel/internal/scoring"
	"github.com/hyprsh/kestrel/internal/scoring/profiles"
	"github.com/hyprsh/kestrel/internal/settings"
	"github.com/hyprsh/kestrel/internal/store"
	"github.com/hyprsh/kestrel/internal/store/storetest"
)

type clock struct{ now time.Time }

func (c *clock) Now() time.Time { return c.now }

type rig struct {
	svc      *acquire.Service
	lib      *library.Service
	idx      *ixfake.Indexer
	idx2     *ixfake.Indexer
	asked2   *atomic.Int64 // the searches idx2 answered
	tap      *tap          // the searches idx answered
	inst     *instances.Service
	idxID    int64
	sab      *dcfake.Client
	clock    *clock
	titleID  int64
	versions map[slot.Slot]int64
	// deps rebuild a Service over the same rows, as after a restart.
	deps acquire.Deps
}

type secondIndexer struct {
	*ixfake.Indexer
	asked *atomic.Int64
}

func (i secondIndexer) Search(ctx context.Context, conn plugin.Connection, q indexer.SearchQuery) (indexer.SearchResult, error) {
	i.asked.Add(1)
	return i.Indexer.Search(ctx, conn, q)
}

func (secondIndexer) Describe() plugin.Manifest {
	m := ixfake.New("").Describe()
	m.ID = "fake_indexer_2"
	return m
}

var defaultProfiles = map[slot.Slot]string{slot.Standard: "hd-primary", slot.FourK: "4k-primary"}

func newRig(t *testing.T, slots ...slot.Slot) *rig {
	t.Helper()
	if len(slots) == 0 {
		slots = []slot.Slot{slot.Standard}
	}
	var specs []library.VersionSpec
	for _, s := range slots {
		specs = append(specs, library.VersionSpec{Slot: s, Profile: defaultProfiles[s]})
	}
	return newRigWith(t, specs...)
}

func newRigWith(t *testing.T, specs ...library.VersionSpec) *rig {
	t.Helper()
	return newRigOf(t, paddington(), specs...)
}

// newRigOf is newRigWith for a Movie with other details.
func newRigOf(t *testing.T, details metadata.MovieDetails, specs ...library.VersionSpec) *rig {
	t.Helper()
	ctx := context.Background()
	st, err := store.Open(ctx, store.Options{Dir: storetest.Dir(t)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	clk := &clock{now: time.Date(2026, 10, 17, 12, 0, 0, 0, time.UTC)}

	idx, idx2, sab := ixfake.New("k"), ixfake.New("k"), dcfake.New("k")
	asked2, tp := &atomic.Int64{}, &tap{}
	reg := plugin.NewRegistry()
	for _, err := range []error{
		reg.Register(indexer.Contract, tapped{idx, tp}),
		reg.Register(indexer.Contract, secondIndexer{idx2, asked2}),
		reg.Register(downloadclient.Contract, sab),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	inst := instances.NewService(st, reg)
	cfg := map[string]any{"api_key": "k"}
	ix, err := inst.Create(ctx, instances.New{PluginID: ixfake.ID, Name: "Alpha", Priority: 1, Config: cfg})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := inst.Create(ctx, instances.New{PluginID: dcfake.ID, Name: "SAB", Config: map[string]any{"api_key": "k", "movie_category": "films"}}); err != nil {
		t.Fatal(err)
	}

	lib := library.New(st, clk.Now)
	id, err := lib.AddMovie(ctx, library.AddMovie{Details: details, PrimaryLanguage: "en", Versions: specs, RootFolder: "/data/media/movies"})
	if err != nil {
		t.Fatal(err)
	}
	d, err := lib.Get(ctx, id, library.View{Country: "US", Now: clk.Now()})
	if err != nil {
		t.Fatal(err)
	}
	versions := map[slot.Slot]int64{}
	for _, v := range d.Versions {
		versions[v.Slot] = v.ID
	}

	ixSvc := indexers.New(inst, st, clk.Now)
	ixSvc.SetSleep(func(ctx context.Context, _ time.Duration) error { return ctx.Err() })
	deps := acquire.Deps{
		Store: st, Clock: clk.Now, Library: lib, Profiles: profiles.New(st, settings.New(st)),
		Indexers: ixSvc, Downloads: downloads.New(inst), Slots: slots.New(st),
	}
	svc, err := acquire.New(deps)
	if err != nil {
		t.Fatal(err)
	}
	return &rig{svc: svc, lib: lib, idx: idx, idx2: idx2, asked2: asked2, tap: tp, inst: inst, idxID: ix.ID, sab: sab, clock: clk, titleID: id, versions: versions, deps: deps}
}

func paddington() metadata.MovieDetails {
	return metadata.MovieDetails{
		TMDBID: 116149, IMDbID: "tt1109624", Title: "Paddington", OriginalTitle: "Paddington", OriginalLanguage: "en", Year: 2014, Runtime: 95,
		ReleaseDates: metadata.ReleaseDates{{Country: "US", Type: metadata.Theatrical, Date: time.Date(2015, 1, 16, 0, 0, 0, 0, time.UTC), Certification: "PG"}},
		Translations: []metadata.Translation{{Language: "de", Country: "DE", Title: "Ein Bär namens Paddington"}},
	}
}

func (r *rig) publish(t *testing.T, name string, ago time.Duration) {
	t.Helper()
	err := r.idx.Publish(indexer.Release{
		Title: name, IMDBID: "tt1109624", TMDBID: 116149, Size: 8 << 30, PublishDate: r.clock.now.Add(-ago), Categories: []int{2040},
	}, []byte("<nzb>"+name+"</nzb>"))
	if err != nil {
		t.Fatal(err)
	}
}

const (
	hd1080 = "Paddington.2014.1080p.BluRay.x264-GRP"
	uhd    = "Paddington.2014.2160p.WEB-DL.x265-GRP"
	german = "Paddington.2014.GERMAN.1080p.BluRay.x264-GRP"
)

func (r *rig) found(t *testing.T, res acquire.SearchResult, name string) acquire.Found {
	t.Helper()
	for _, f := range res.Items {
		if f.Name == name {
			return f
		}
	}
	t.Fatalf("no release %q in %d results", name, len(res.Items))
	return acquire.Found{}
}

func codes(f acquire.Found) []scoring.Rejection {
	var out []scoring.Rejection
	for _, rj := range f.Rejections {
		out = append(out, rj.Code)
	}
	return out
}

func TestASearchScoresEveryReleaseAgainstTheVersionsProfile(t *testing.T) {
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	r.publish(t, uhd, 2*time.Hour)
	r.publish(t, german, 3*time.Hour)

	res, err := r.svc.Search(context.Background(), r.versions[slot.Standard])
	if err != nil {
		t.Fatal(err)
	}

	if len(res.Items) != 3 || len(res.Failures) != 0 {
		t.Fatalf("result = %+v", res)
	}
	ok := r.found(t, res, hd1080)
	if ok.ID == "" || ok.Indexer != "Alpha" || ok.Fits != acquire.FitsThisSlot || len(ok.Rejections) != 0 || ok.Quality != "Bluray-1080p" || ok.Size != 8<<30 {
		t.Errorf("1080p release = %+v", ok)
	}
	if res.Items[0].Name != hd1080 {
		t.Errorf("first result is %q, want the acceptable one first", res.Items[0].Name)
	}
	other := r.found(t, res, uhd)
	if other.Fits != acquire.FitsOtherSlot || !slices.Equal(codes(other), []scoring.Rejection{acquire.RejectOtherSlot}) || other.Rejections[0].Overridable {
		t.Errorf("2160p release for a Title with only a Standard Version = %+v, want other_slot, not overridable", other)
	}
	de := r.found(t, res, german)
	if de.Fits != acquire.FitsThisSlot || !slices.Contains(codes(de), scoring.RejectLanguage) || !de.Rejections[0].Overridable {
		t.Errorf("German release for an English household = %+v, want an overridable language rejection", de)
	}
}

func TestASearchReadsTheCodecsAndAudioOffAReleaseName(t *testing.T) {
	r := newRig(t)
	if err := r.idx.Publish(indexer.Release{
		Title: betterEnglish, IMDBID: "tt1109624", TMDBID: 116149, Size: 8 << 30, PublishDate: r.clock.now.Add(-time.Hour), Categories: []int{2040},
	}, []byte("<nzb>x</nzb>")); err != nil {
		t.Fatal(err)
	}
	res, err := r.svc.Search(context.Background(), r.versions[slot.Standard])
	if err != nil {
		t.Fatal(err)
	}
	f := r.found(t, res, betterEnglish)
	if f.VideoCodec != "H.264" || f.HDR != "" || f.AudioCodec != "DDP" || f.AudioChannels != "5.1" {
		t.Errorf("media = %q %q %q %q, want H.264, none, DDP, 5.1", f.VideoCodec, f.HDR, f.AudioCodec, f.AudioChannels)
	}
}

func TestASearchPassesOnWhatTheIndexerSaysAboutARelease(t *testing.T) {
	r := newRig(t)
	err := r.idx.Publish(indexer.Release{
		Title: hd1080, IMDBID: "tt1109624", TMDBID: 116149, Size: 8 << 30, PublishDate: r.clock.now.Add(-time.Hour), Categories: []int{2040},
		InfoURL: "https://alpha.example/details/1", Grabs: 412, Group: "NTb",
	}, []byte("<nzb>x</nzb>"))
	if err != nil {
		t.Fatal(err)
	}

	res, err := r.svc.Search(context.Background(), r.versions[slot.Standard])
	if err != nil {
		t.Fatal(err)
	}

	if f := r.found(t, res, hd1080); f.InfoURL == "" || f.Grabs != 412 || f.Group != "NTb" {
		t.Errorf("info = %q, grabs = %d, group = %q, want the indexer's", f.InfoURL, f.Grabs, f.Group)
	}
}

func TestATextHitIsKeptOnlyWhenItIsTheSameTitle(t *testing.T) {
	r := newRig(t)
	for _, name := range []string{hd1080, "Paddington.Brown.2014.1080p.BluRay.x264-GRP"} {
		err := r.idx.Publish(indexer.Release{Title: name, Size: 8 << 30, PublishDate: r.clock.now.Add(-time.Hour), Categories: []int{2040}}, []byte("n"))
		if err != nil {
			t.Fatal(err)
		}
	}

	res, err := r.svc.Search(context.Background(), r.versions[slot.Standard])
	if err != nil {
		t.Fatal(err)
	}

	if len(res.Items) != 1 || res.Items[0].Name != hd1080 {
		t.Errorf("items = %+v, want only the release of this Title", res.Items)
	}
}

func TestEachVersionSeesTheSameReleasesFromItsOwnSlot(t *testing.T) {
	r := newRig(t, slot.Standard, slot.FourK)
	r.publish(t, hd1080, time.Hour)
	r.publish(t, uhd, time.Hour)

	hd, err := r.svc.Search(context.Background(), r.versions[slot.Standard])
	if err != nil {
		t.Fatal(err)
	}
	u, err := r.svc.Search(context.Background(), r.versions[slot.FourK])
	if err != nil {
		t.Fatal(err)
	}

	if r.found(t, hd, hd1080).Fits != acquire.FitsThisSlot || r.found(t, hd, uhd).Fits != acquire.FitsOtherSlot {
		t.Errorf("Standard Version results = %+v", hd.Items)
	}
	if r.found(t, u, uhd).Fits != acquire.FitsThisSlot || r.found(t, u, hd1080).Fits != acquire.FitsOtherSlot {
		t.Errorf("4K Version results = %+v", u.Items)
	}
}

func TestAnSDReleaseFitsTheAnyVersion(t *testing.T) {
	ctx := context.Background()
	r := newRigWith(t,
		library.VersionSpec{Slot: slot.Standard, Profile: "any-primary"},
	)
	const sdRelease = "Paddington.2014.576p.BluRay.x264-GRP"
	r.publish(t, sdRelease, time.Hour)
	r.publish(t, uhd, time.Hour)

	for _, slot := range []slot.Slot{slot.Standard} {
		res, err := r.svc.Search(ctx, r.versions[slot])
		if err != nil {
			t.Fatal(err)
		}
		f := r.found(t, res, sdRelease)
		if f.Fits != acquire.FitsThisSlot || len(f.Rejections) != 0 {
			t.Errorf("SD release for the %v Version = %+v, want it to fit", slot, f)
		}
		if _, err := r.svc.Grab(ctx, r.versions[slot], f.ID, false); err != nil {
			t.Errorf("grab for the %v Version: %v", slot, err)
		}
		if u := r.found(t, res, uhd); u.Fits != acquire.FitsOtherSlot {
			t.Errorf("2160p release for the %v Version = %+v, want other_slot", slot, u)
		}
	}
}

func TestSearchingAnUnknownVersionIsNotFound(t *testing.T) {
	r := newRig(t)
	if _, err := r.svc.Search(context.Background(), 999); !errors.Is(err, library.ErrNotFound) {
		t.Errorf("err = %v, want library.ErrNotFound", err)
	}
}

func TestGrabbingAReleaseSendsItsNZBToTheClientAndRecordsTheGrab(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)

	g, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, false)
	if err != nil {
		t.Fatal(err)
	}

	if g.State != "sent" || g.ReleaseName != hd1080 || g.ClientID == "" || g.VersionID != r.versions[slot.Standard] || g.TitleID != r.titleID || g.Score != f.Score || g.Overridden || g.IsUpgrade {
		t.Errorf("grab = %+v", g)
	}
	items, _ := r.sab.List(ctx, r.sab.Conn(0), "films")
	if len(items) != 1 || items[0].ClientID != g.ClientID || items[0].Name != hd1080 {
		t.Errorf("the client holds %+v, want the grabbed release in the Movie category", items)
	}
	again, err := r.svc.GetGrab(ctx, g.ID)
	if err != nil || again.ClientID != g.ClientID || again.State != "sent" {
		t.Errorf("GetGrab = %+v, %v", again, err)
	}
}

func TestGrabbingARejectedReleaseNeedsTheOverride(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, german, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, german)

	_, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, false)
	var rej *acquire.RejectedError
	if !errors.As(err, &rej) || rej.NotOverridable() || !slices.Contains(rej.Rejections, scoring.RejectLanguage) {
		t.Fatalf("err = %v, want an overridable rejection", err)
	}

	g, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, true)
	if err != nil || !g.Overridden {
		t.Fatalf("Grab anyway = %+v, %v", g, err)
	}
}

func TestAReleaseForAnotherSlotCanNeverBeGrabbed(t *testing.T) {
	ctx := context.Background()
	r := newRig(t) // a Standard-only Title: a 2160p Release fits the 4K Slot, which it has no Version for
	r.publish(t, uhd, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, uhd)

	for _, override := range []bool{false, true} {
		_, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, override)
		var rej *acquire.RejectedError
		if !errors.As(err, &rej) || !rej.NotOverridable() {
			t.Errorf("override=%v: err = %v, want a not-overridable rejection", override, err)
		}
	}
	if items, _ := r.sab.List(ctx, r.sab.Conn(0), ""); len(items) != 0 {
		t.Errorf("the client was sent %d jobs", len(items))
	}
}

func TestABlocklistedReleaseIsRejectedAndNeverGrabbable(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)
	if slices.Contains(codes(f), scoring.RejectBlocklisted) {
		t.Fatal("blocklisted before it was added")
	}
	if err := r.svc.Block(ctx, acquire.BlockEntry{ReleaseName: hd1080, IndexerID: r.idxID, GUID: f.GUID, PublishedAt: f.PublishedAt, Size: f.Size, Reason: "failed"}); err != nil {
		t.Fatal(err)
	}

	res, _ = r.svc.Search(ctx, r.versions[slot.Standard])
	f = r.found(t, res, hd1080)
	if !slices.Contains(codes(f), scoring.RejectBlocklisted) || f.Rejections[slices.Index(codes(f), scoring.RejectBlocklisted)].Overridable {
		t.Errorf("rejections = %+v, want blocklisted, not overridable", f.Rejections)
	}
	_, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, true)
	var rej *acquire.RejectedError
	if !errors.As(err, &rej) || !rej.NotOverridable() {
		t.Errorf("Grab anyway of a blocklisted release: err = %v", err)
	}
}

func TestABlocklistEntryAlsoCatchesTheSameReleaseFromAnotherIndexerWithinTwoMinutesAndTwoMegabytes(t *testing.T) {
	r := newRig(t)
	entry := func(idx int64, at time.Time, size int64) acquire.BlockEntry {
		return acquire.BlockEntry{ReleaseName: hd1080, IndexerID: idx, GUID: "elsewhere", PublishedAt: at, Size: size, Reason: "failed"}
	}
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(context.Background(), r.versions[slot.Standard])
	f := r.found(t, res, hd1080)

	for _, tc := range []struct {
		name    string
		entry   acquire.BlockEntry
		blocked bool
	}{
		{"within the window", entry(r.idxID+1, f.PublishedAt.Add(90*time.Second), f.Size+1<<20), true},
		{"posted too far apart", entry(r.idxID+1, f.PublishedAt.Add(3*time.Minute), f.Size), false},
		{"sizes too far apart", entry(r.idxID+1, f.PublishedAt, f.Size+3<<20), false},
		{"another title", acquire.BlockEntry{ReleaseName: "Other.2014.1080p.BluRay.x264-GRP", IndexerID: r.idxID + 1, GUID: "x", PublishedAt: f.PublishedAt, Size: f.Size, Reason: "failed"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rr := newRig(t)
			rr.publish(t, hd1080, time.Hour)
			if err := rr.svc.Block(context.Background(), tc.entry); err != nil {
				t.Fatal(err)
			}
			res, _ := rr.svc.Search(context.Background(), rr.versions[slot.Standard])
			got := slices.Contains(codes(rr.found(t, res, hd1080)), scoring.RejectBlocklisted)
			if got != tc.blocked {
				t.Errorf("blocklisted = %v, want %v", got, tc.blocked)
			}
		})
	}
}

func TestAGrabNeedsAReleaseFromARecentSearch(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)

	if _, err := r.svc.Grab(ctx, r.versions[slot.Standard], "nope", false); !errors.Is(err, acquire.ErrReleaseExpired) {
		t.Errorf("unknown release: err = %v, want ErrReleaseExpired", err)
	}
	r.clock.now = r.clock.now.Add(6*time.Hour + time.Minute)
	if _, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, false); !errors.Is(err, acquire.ErrReleaseExpired) {
		t.Errorf("after six hours: err = %v, want ErrReleaseExpired", err)
	}
}

func TestAReleaseTheIndexerNoLongerHasIsGone(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)
	r.idx.Remove(hd1080)

	_, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, false)
	if !errors.Is(err, acquire.ErrReleaseGone) {
		t.Errorf("err = %v, want ErrReleaseGone", err)
	}
}

func TestASpentGrabBudgetSurfacesAsAPluginError(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)
	r.idx.Exhaust(plugin.LimitGrab, time.Minute)

	_, err := r.svc.Grab(ctx, r.versions[slot.Standard], f.ID, false)
	if pe := plugin.AsError(err); pe.Code != plugin.CodeRateLimited || pe.Limit != plugin.LimitGrab {
		t.Errorf("err = %v", err)
	}
}

func TestAReleaseFromAnotherTitlesSearchCannotBeGrabbedForThisVersion(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.publish(t, hd1080, time.Hour)
	res, _ := r.svc.Search(ctx, r.versions[slot.Standard])
	f := r.found(t, res, hd1080)

	if _, err := r.svc.Grab(ctx, 999, f.ID, false); !errors.Is(err, library.ErrNotFound) {
		t.Errorf("err = %v, want library.ErrNotFound", err)
	}
}

func fitOfSearches(t *testing.T, r *rig) (rows int, fit int) {
	t.Helper()
	if err := r.deps.Store.Read().QueryRow(`SELECT COUNT(*), COALESCE(SUM(fit), 0) FROM indexer_searches`).Scan(&rows, &fit); err != nil {
		t.Fatal(err)
	}
	return rows, fit
}

func TestASearchMarksTheIndexerFitWhenItReturnedAReleaseForAVersionsSlot(t *testing.T) {
	r := newRig(t)
	r.publish(t, uhd, time.Hour) // a 2160p release: no Standard Version fits it

	if _, err := r.svc.Search(context.Background(), r.versions[slot.Standard]); err != nil {
		t.Fatal(err)
	}
	if rows, fit := fitOfSearches(t, r); rows != 1 || fit != 0 {
		t.Fatalf("after a search that found only 2160p: %d searches, %d fit", rows, fit)
	}

	r.publish(t, hd1080, time.Hour)
	if _, err := r.svc.Search(context.Background(), r.versions[slot.Standard]); err != nil {
		t.Fatal(err)
	}
	if rows, fit := fitOfSearches(t, r); rows != 2 || fit != 1 {
		t.Errorf("after a search that found a 1080p one: %d searches, %d fit, want 2 and 1", rows, fit)
	}
}
