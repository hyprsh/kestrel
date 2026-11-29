package jobs_test

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/hyprsh/kestrel/internal/acquire"
	"github.com/hyprsh/kestrel/internal/jobs"
)

// textLog is a logger at level that writes slog's text lines to the returned buffer.
func textLog(level slog.Level) (*slog.Logger, *bytes.Buffer) {
	var buf bytes.Buffer
	return slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: level})), &buf
}

func lines(buf *bytes.Buffer) []string {
	return strings.FieldsFunc(buf.String(), func(r rune) bool { return r == '\n' })
}

func TestEveryPassLogsOneLineWithItsLoopAndHowLongItTook(t *testing.T) {
	log, buf := textLog(slog.LevelDebug)
	r := jobs.New(log)
	r.Add(jobs.Loop{Name: "health", Every: hourly, Run: func(ctx context.Context) error {
		jobs.ReportOutcome(ctx, jobs.OutcomeUpToDate, "nothing newer")
		return nil
	}})
	r.Add(jobs.Loop{Name: "updates", Every: hourly, Run: func(context.Context) error { return errors.New("github is down") }})

	_ = r.Pass(context.Background(), "health")
	got := lines(buf)
	if len(got) != 1 || !strings.Contains(got[0], "level=INFO") || !strings.Contains(got[0], "loop=health") ||
		!strings.Contains(got[0], "took=") || !strings.Contains(got[0], `outcome="nothing newer"`) {
		t.Fatalf("a successful pass logged %q, want one INFO line with loop, took and outcome", got)
	}

	buf.Reset()
	if err := r.Pass(context.Background(), "updates"); err == nil {
		t.Fatal("the failing pass returned no error")
	}
	got = lines(buf)
	if len(got) != 1 || !strings.Contains(got[0], "level=ERROR") || !strings.Contains(got[0], "loop=updates") ||
		!strings.Contains(got[0], "took=") || !strings.Contains(got[0], `err="github is down"`) {
		t.Fatalf("a failed pass logged %q, want one ERROR line with loop, took and err", got)
	}
}

func TestAPollThatMovedNoGrabLogsAtDebugAndOneThatDidAtInfo(t *testing.T) {
	log, buf := textLog(slog.LevelDebug)
	a := &fakeAcquire{poll: acquire.PollResult{Active: true}}
	r := jobs.Standard(jobs.Deps{Acquire: a, Library: &fakeLibrary{}, Clock: func() time.Time { return now }, Logger: log})

	_ = r.Pass(context.Background(), jobs.Poll)
	if got := lines(buf); len(got) != 1 || !strings.Contains(got[0], "level=DEBUG") || !strings.Contains(got[0], "loop=poll") || !strings.Contains(got[0], "count=0") {
		t.Fatalf("a poll that moved nothing logged %q, want one DEBUG line", got)
	}

	buf.Reset()
	a.poll.Changed = 2
	_ = r.Pass(context.Background(), jobs.Poll)
	if got := lines(buf); len(got) != 1 || !strings.Contains(got[0], "level=INFO") || !strings.Contains(got[0], "count=2") {
		t.Fatalf("a poll that moved 2 Grabs logged %q, want one INFO line with the count", got)
	}
}

func TestAtWarnASuccessfulPassLogsNothing(t *testing.T) {
	log, buf := textLog(slog.LevelWarn)
	r := jobs.New(log)
	r.Add(jobs.Loop{Name: "health", Every: hourly, Run: func(context.Context) error { return nil }})

	_ = r.Pass(context.Background(), "health")
	if buf.Len() != 0 {
		t.Fatalf("at warn a successful pass logged %q", buf.String())
	}
}
