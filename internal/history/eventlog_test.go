package history_test

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	"github.com/hyprsh/kestrel/internal/history"
	"github.com/hyprsh/kestrel/internal/store"
	"github.com/hyprsh/kestrel/internal/store/storetest"
)

// loggedService is a Service whose logger writes slog's text lines at level to the returned buffer.
func loggedService(t *testing.T, level slog.Level) (*history.Service, *bytes.Buffer) {
	t.Helper()
	st, err := store.Open(context.Background(), store.Options{Dir: storetest.Dir(t)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	var buf bytes.Buffer
	log := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: level}))
	return history.New(st, nil, log), &buf
}

func TestEveryRecordedEventIsLoggedAtItsKindsLevel(t *testing.T) {
	ctx := history.WithTrigger(context.Background(), history.Person("ana", "title page"))
	for _, c := range []struct {
		kind  history.Kind
		level string
	}{
		{history.GrabSent, "level=INFO"},
		{history.GrabCompleted, "level=DEBUG"},  // routine
		{history.OriginalOffered, "level=WARN"}, // routine, but a Warning
		{history.ImportStalled, "level=WARN"},
		{history.GrabFailed, "level=ERROR"},
	} {
		h, buf := loggedService(t, slog.LevelDebug)
		// No Title 7 or Grab 9 exists, so the write fails: the event is logged all the same.
		h.Record(ctx, history.Event{Kind: c.kind, Message: "something happened", Reason: "chosen by a search", TitleID: 7, GrabID: 9})
		var got string
		for _, l := range strings.Split(buf.String(), "\n") {
			if strings.Contains(l, `msg="something happened"`) {
				got = l
			}
		}
		for _, want := range []string{c.level, `msg="something happened"`, "kind=" + string(c.kind), "trigger=person:ana", `reason="chosen by a search"`, "title_id=7", "grab_id=9"} {
			if !strings.Contains(got, want) {
				t.Errorf("%s logged %q, want %s in it", c.kind, got, want)
			}
		}
		for _, unset := range []string{"version_id", "episode_id", "request_id"} {
			if strings.Contains(got, unset) {
				t.Errorf("%s logged %q, with %s that is not set", c.kind, got, unset)
			}
		}
	}
}

func TestAtWarnAPlainEventLogsNothing(t *testing.T) {
	h, buf := loggedService(t, slog.LevelWarn)
	ctx := history.WithTrigger(context.Background(), history.Job(history.TriggerSweep, ""))
	h.Record(ctx, history.Event{Kind: history.GrabSent, Message: "grabbed", Reason: "due"})
	if buf.Len() != 0 {
		t.Fatalf("at warn a Plain event logged %q", buf.String())
	}
}
