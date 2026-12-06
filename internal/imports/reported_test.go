package imports_test

import (
	"context"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/imports"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/reports"
	"github.com/hyprsh/kestrel/internal/slot"
)

// noAcquire stands in for acquire: the Import is what these tests look at, not the blocklist or the search.
type noAcquire struct{}

func (noAcquire) BlockFile(context.Context, int64, int64, int64, string) (string, error) {
	return "Old.Release", nil
}

func (noAcquire) StartUpgradeSearch(context.Context, int64, library.Scope, func(acquire.Finished)) (bool, error) {
	return false, nil
}

func report(t *testing.T, r *rig, in reports.Input) {
	t.Helper()
	svc := reports.New(reports.Deps{Store: r.st, Library: r.lib, Acquire: noAcquire{}, Clock: func() time.Time { return seriesNow }})
	in.Source, in.SourceRef, in.Category, in.Reporter = "silo", "ref-1", "audio", "anna"
	if _, _, err := svc.Submit(context.Background(), in); err != nil {
		t.Fatal(err)
	}
}

func TestAnyAcceptableFileReplacesAReportedMovieFileWhateverItsScore(t *testing.T) {
	r := newRig(t)
	r.held(t, "old.mkv", 100000)
	report(t, r, reports.Input{Kind: library.Movie, TMDBID: 116149, Target: reports.Movie})
	g := r.job(t, 1, map[string]string{"paddington.mkv": "video"})
	r.prober.info["paddington.mkv"] = good()

	res := r.svc.Import(context.Background(), g)

	if res.Status != imports.Imported {
		t.Fatalf("result = %+v, want the lower-scoring file imported over the reported one", res)
	}
	if v := r.version(t); v.File == nil || v.File.Path != res.Path || v.File.Reported {
		t.Errorf("file = %+v, want the new, unreported one", v.File)
	}
}

func TestAnyAcceptableFileReplacesAReportedEpisodeFileWhateverItsScore(t *testing.T) {
	s := newSeriesRig(t)
	first := s.download(t, "Night.Show.S01E01.1080p.WEB-DL.H264-GRP", 1, []string{"show.mkv"})
	if res := s.svc.Import(context.Background(), first); resultOf(t, res, 1, 1).Status != imports.Imported {
		t.Fatalf("first import = %+v", res)
	}
	c := s.episodes(t)[0].Cells[slot.Standard]
	if err := s.lib.ApplyRescore(context.Background(), []library.Rescored{{FileID: c.File.ID, Score: 100000}}); err != nil {
		t.Fatal(err)
	}
	report(t, s.rig, reports.Input{Kind: library.Series, TVDBID: 5001, Target: reports.Episode, Season: 1, Episode: 1, Numbering: "tvdb"})
	if c := s.episodes(t)[0].Cells[slot.Standard]; !c.Reported {
		t.Fatalf("cell = %+v, want it reported", c)
	}

	res := s.svc.Import(context.Background(), s.download(t, "Night.Show.S01E01.1080p.WEB-DL.H264-OTHER", 2, []string{"show.other.mkv"}))

	if e := resultOf(t, res, 1, 1); e.Status != imports.Imported {
		t.Fatalf("result = %+v, want the lower-scoring file imported over the reported one", res)
	}
	if c := s.episodes(t)[0].Cells[slot.Standard]; c.File == nil || c.File.ReleaseName != "Night.Show.S01E01.1080p.WEB-DL.H264-OTHER" || c.Reported {
		t.Errorf("cell = %+v (file %+v), want the new, unreported file", c, c.File)
	}
}

func TestAReportNumberedAnotherWayFindsItsEpisodeByTheTVDBID(t *testing.T) {
	s := newSeriesRig(t)
	first := s.download(t, "Night.Show.S01E02.1080p.WEB-DL.H264-GRP", 1, []string{"show.mkv"})
	if res := s.svc.Import(context.Background(), first); resultOf(t, res, 1, 2).Status != imports.Imported {
		t.Fatalf("first import = %+v", res)
	}

	report(t, s.rig, reports.Input{Kind: library.Series, TVDBID: 5001, Target: reports.Episode, Season: 1, Episode: 1, Numbering: "tmdb", EpisodeTVDBID: 2})

	eps := s.episodes(t)
	if !eps[1].Cells[slot.Standard].Reported || eps[0].Cells[slot.Standard].Reported {
		t.Errorf("reported: S01E01 %v, S01E02 %v; want S01E02, TheTVDB's episode 2, whatever TMDB calls it", eps[0].Cells[slot.Standard].Reported, eps[1].Cells[slot.Standard].Reported)
	}
}
