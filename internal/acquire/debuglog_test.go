package acquire_test

import (
	"bytes"
	"context"
	"log/slog"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/indexers"
	"github.com/hyprsh/kestrel/internal/library"
	downloadclient "github.com/hyprsh/kestrel/internal/plugin/downloadclient/v1"
	"github.com/hyprsh/kestrel/internal/slot"
)

// logTo rebuilds the rig's Service, and its indexers host, to log at level into the returned buffer.
func (r *rig) logTo(t *testing.T, level slog.Level) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: level}))
	r.deps.Indexers.(*indexers.Service).SetLogger(log)
	r.deps.Logger = log
	svc, err := acquire.New(r.deps)
	if err != nil {
		t.Fatal(err)
	}
	r.svc = svc
	return &buf
}

// logLines are the lines in buf that contain every one of the parts.
func logLines(buf *bytes.Buffer, parts ...string) []string {
	var out []string
	for _, l := range strings.Split(buf.String(), "\n") {
		keep := l != ""
		for _, p := range parts {
			keep = keep && strings.Contains(l, p)
		}
		if keep {
			out = append(out, l)
		}
	}
	return out
}

func TestADebugSweepLogsEachIndexerQueryAndOneSummaryButNoRelease(t *testing.T) {
	r := newRig(t)
	buf := r.logTo(t, slog.LevelDebug)
	r.publish(t, hd1080, time.Hour)
	r.publish(t, uhd, 2*time.Hour)
	r.publish(t, german, 3*time.Hour)

	out, err := r.svc.SearchWanted(context.Background(), r.titleID, []int64{r.versions[slot.Standard]})
	if err != nil || len(out.Grabbed) != 1 {
		t.Fatalf("SearchWanted = %+v, %v", out, err)
	}

	if q := logLines(buf, "level=DEBUG", "indexer=Alpha", "imdb=tt1109624", "releases=3", "took="); len(q) != 1 {
		t.Errorf("query lines = %q, want one for Alpha with what was asked, the Releases and the time\n%s", q, buf)
	}
	sum := logLines(buf, "level=DEBUG", "title=Paddington", "slot=Standard")
	if len(sum) != 1 {
		t.Fatalf("summary lines = %q, want one\n%s", sum, buf)
	}
	for _, want := range []string{"releases=3", "rejected=2", "other_slot=1", "language(German)=1", "picked=\"" + hd1080 + " (score "} {
		if !strings.Contains(sum[0], want) {
			t.Errorf("summary %q lacks %q", sum[0], want)
		}
	}
	if got := logLines(buf, "release="); len(got) != 0 {
		t.Errorf("a sweep logged per-Release lines %q", got)
	}
}

func TestADebugInteractiveSearchLogsEachReleaseWithItsScoreAndRejections(t *testing.T) {
	r := newRig(t)
	buf := r.logTo(t, slog.LevelDebug)
	r.publish(t, hd1080, time.Hour)
	r.publish(t, uhd, 2*time.Hour)

	if _, err := r.svc.Releases(context.Background(), r.versions[slot.Standard], library.Scope{}, true); err != nil {
		t.Fatal(err)
	}

	fit := logLines(buf, "level=DEBUG", "release="+hd1080, "indexer=Alpha", "score=", "fits=true")
	other := logLines(buf, "level=DEBUG", "release="+uhd, "indexer=Alpha", "score=", "rejections=other_slot")
	if len(fit) != 1 || len(other) != 1 {
		t.Errorf("release lines: fitting %q, other Slot %q, want one each\n%s", fit, other, buf)
	}
}

func TestADebugPollLogsEachGrabItMovedAndNothingWhenNoneMoved(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	g := r.twoCandidates(t)
	buf := r.logTo(t, slog.LevelDebug)

	if _, err := r.svc.Poll(ctx); err != nil {
		t.Fatal(err)
	}
	if buf.Len() != 0 {
		t.Fatalf("a poll that moved nothing logged %q", buf)
	}

	_ = r.sab.Fail(g.ClientID, downloadclient.FailureFailed, "Aborted, cannot be completed")
	if _, err := r.svc.Poll(ctx); err != nil {
		t.Fatal(err)
	}
	moved := logLines(buf, "level=DEBUG", "grab="+strconv.FormatInt(g.ID, 10), "release="+g.ReleaseName, "from=sent", "to=failed", "failure=download_failed", "Aborted")
	if len(moved) != 1 {
		t.Errorf("moved lines = %q, want one for the failed Grab\n%s", moved, buf)
	}
}

func TestAtInfoNoneOfTheDebugLinesAppear(t *testing.T) {
	ctx := context.Background()
	r := newRig(t)
	buf := r.logTo(t, slog.LevelInfo)
	r.publish(t, hd1080, time.Hour)
	r.publish(t, hd1080web, 2*time.Hour)

	out, err := r.svc.SearchWanted(ctx, r.titleID, []int64{r.versions[slot.Standard]})
	if err != nil || len(out.Grabbed) != 1 {
		t.Fatalf("SearchWanted = %+v, %v", out, err)
	}
	if _, err := r.svc.Releases(ctx, r.versions[slot.Standard], library.Scope{}, true); err != nil {
		t.Fatal(err)
	}
	_ = r.sab.Fail(out.Grabbed[0].ClientID, downloadclient.FailureFailed, "Aborted")
	if _, err := r.svc.Poll(ctx); err != nil {
		t.Fatal(err)
	}
	if buf.Len() != 0 {
		t.Errorf("at info the search, Interactive search and poll logged %q", buf)
	}
}
