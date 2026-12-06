package acquire_test

import (
	"context"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/library"
	"github.com/hyprsh/kestrel/internal/reports"
)

// awaited is acquire with a signal on done once each search it starts has finished.
type awaited struct {
	*acquire.Service
	done chan struct{}
}

func (a awaited) StartUpgradeSearch(ctx context.Context, versionID int64, scope library.Scope, finished func(acquire.Finished)) (bool, error) {
	return a.Service.StartUpgradeSearch(ctx, versionID, scope, func(f acquire.Finished) {
		finished(f)
		a.done <- struct{}{}
	})
}

// reports is a reports Service over the rig; done says when a search it started has finished.
func (r *rig) reports() (*reports.Service, chan struct{}) {
	done := make(chan struct{}, 4)
	return reports.New(reports.Deps{Store: r.deps.Store, Clock: r.clock.Now, Library: r.lib, Acquire: awaited{r.svc, done}}), done
}

func wait(t *testing.T, done chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the search did not finish")
	}
}

func TestAReportedMovieAtItsCutoffIsBlocklistedAndReplacedByALowerScoringRelease(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	r.atCutoff(t, -100000)
	r.fillQuality(t, 100000, "WEBDL-1080p") // "Paddington.2014.1080p", at its Cutoff and scoring far above hd1080
	r.publish(t, hd1080, time.Hour)
	r.publish(t, "Paddington.2014.1080p", time.Hour)

	svc, done := r.reports()
	rep, created, err := svc.Submit(ctx, reports.Input{
		Source: "silo", SourceRef: "ref-1", Kind: library.Movie, TMDBID: 116149, Target: reports.Movie, Category: "video", Reporter: "anna",
	})
	if err != nil || !created || rep.Status != reports.Open {
		t.Fatalf("Submit = %+v, %v, %v", rep, created, err)
	}
	wait(t, done)

	blocked, err := r.svc.Blocklist(ctx, r.titleID)
	if err != nil || len(blocked) != 1 || blocked[0].ReleaseName != "Paddington.2014.1080p" {
		t.Errorf("Blocklist = %+v, %v, want the reported file's release", blocked, err)
	}
	grabs := r.grabRows(t)
	if len(grabs) != 1 || grabs[0].ReleaseName != hd1080 {
		t.Errorf("grabbed %+v, want only %s: the reported release is blocklisted and the other one replaces it despite its Score", grabs, hd1080)
	}
	if got, _ := svc.Get(ctx, rep.ID); got.Status != reports.Open || got.Note != "Grabbed "+hd1080+". It replaces the reported file once it is imported." {
		t.Errorf("report = %+v, want open with a note naming the Grab", got)
	}
}
