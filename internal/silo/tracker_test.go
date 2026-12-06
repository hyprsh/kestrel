package silo_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strconv"
	"testing"
	"time"

	pluginv1 "github.com/Silo-Server/silo-plugin-sdk/pkg/pluginproto/silo/plugin/v1"
	"github.com/Silo-Server/silo-plugin-sdk/pkg/pluginsdk/manifest"

	downloadclient "github.com/hyprsh/kestrel/internal/plugin/downloadclient/v1"
	"github.com/hyprsh/kestrel/internal/silo"
)

const paddingtonOld = "Paddington.2014.1080p.WEB-DL.H264-OLD"

func trackerConn(k *kestrel) *pluginv1.TrackerConnection {
	return &pluginv1.TrackerConnection{Id: "tracker-1", BaseUrl: k.URL(), ApiKey: k.Key}
}

// filled adds Paddington through a Silo Request in the tiers asked and gives each Slot's Version a file, of the frame
// size named per Slot (1920x1080 when none is), whose release name is paddingtonOld.
func filled(t *testing.T, k *kestrel, sizes map[string][2]int, tiers ...string) map[string]int64 {
	t.Helper()
	res := fulfil(t, silo.NewRouter(silo.Options{}), conn(t, k.URL(), k.Key, nil), movie(7), tiers...)
	versions := map[string]int64{}
	for _, sl := range requestOf(t, k, res.Targets[0]).Slots {
		size, ok := sizes[sl.Slot]
		if !ok {
			size = [2]int{1920, 1080}
		}
		probe, _ := json.Marshal(map[string]any{"Width": size[0], "Height": size[1]})
		if _, err := k.st.Write().Exec(`INSERT INTO files (version_id, path, size, release_name, probe, score, imported_at) VALUES (?, ?, 1, ?, ?, 100000, '2026-10-17T12:00:00Z')`,
			*sl.VersionID, "/"+sl.Slot+".mkv", paddingtonOld, string(probe)); err != nil {
			t.Fatal(err)
		}
		versions[sl.Slot] = *sl.VersionID
	}
	return versions
}

func paddingtonIssue(ref, resolution string) *pluginv1.TrackerIssue {
	return &pluginv1.TrackerIssue{
		SiloIssueId: "issue-" + ref, FilingRef: ref, TargetKind: "movie", Title: "Paddington", Year: 2014,
		Ids: map[string]string{"tmdb": strconv.Itoa(paddingtonTMDB)}, Category: "audio", Message: "No sound after ten minutes.\nSilo issue issue-" + ref,
		Reporter: &pluginv1.TrackerReporter{DisplayName: "anna"}, Version: &pluginv1.TrackerVersion{Resolution: resolution},
	}
}

func create(t *testing.T, tr *silo.Tracker, k *kestrel, issue *pluginv1.TrackerIssue) *pluginv1.CreateTrackerIssueResponse {
	t.Helper()
	res, err := tr.CreateIssue(context.Background(), &pluginv1.CreateTrackerIssueRequest{CapabilityId: "kestrel-reports", Connection: trackerConn(k), Issue: issue})
	if err != nil {
		t.Fatalf("CreateIssue: %v", err)
	}
	return res
}

func state(t *testing.T, tr *silo.Tracker, k *kestrel, id string) *pluginv1.TrackerIssueState {
	t.Helper()
	res, err := tr.GetIssues(context.Background(), &pluginv1.GetTrackerIssuesRequest{CapabilityId: "kestrel-reports", Connection: trackerConn(k), ExternalIds: []string{id}})
	if err != nil || len(res.States) != 1 {
		t.Fatalf("GetIssues = %+v, %v", res, err)
	}
	return res.States[0]
}

func setStatus(t *testing.T, tr *silo.Tracker, k *kestrel, id, status string) *pluginv1.SetTrackerIssueStatusResponse {
	t.Helper()
	res, err := tr.SetIssueStatus(context.Background(), &pluginv1.SetTrackerIssueStatusRequest{CapabilityId: "kestrel-reports", Connection: trackerConn(k), ExternalId: id, Status: status, Generation: 1})
	if err != nil {
		t.Fatalf("SetIssueStatus: %v", err)
	}
	return res
}

// blocklisted lists the release names on Kestrel's Blocklist.
func (k *kestrel) blocklisted() []string {
	k.t.Helper()
	var out struct {
		Items []struct {
			ReleaseName string `json:"release_name"`
		} `json:"items"`
	}
	k.get("/blocklist", &out)
	var names []string
	for _, b := range slices.Backward(out.Items) { // oldest first
		names = append(names, b.ReleaseName)
	}
	return names
}

func (k *kestrel) get(path string, out any) {
	k.t.Helper()
	req, _ := http.NewRequest("GET", k.URL()+"/api/v1"+path, nil)
	req.Header.Set("X-Api-Key", k.Key)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		k.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if err := json.Unmarshal(raw, out); err != nil {
		k.t.Fatalf("GET %s: %v in %s", path, err, raw)
	}
}

// grabbed waits for the background search a Report starts to send the release to the download client.
func (k *kestrel) grabbed(release string) bool {
	k.t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		items, err := k.sab.List(context.Background(), k.sab.Conn(0), "")
		if err != nil {
			k.t.Fatal(err)
		}
		if slices.ContainsFunc(items, func(it downloadclient.Item) bool { return it.Name == release }) {
			return true
		}
	}
	return false
}

// replaceFile stands in for the Import of a new file into the Version.
func (k *kestrel) replaceFile(versionID int64, release string) {
	k.t.Helper()
	if _, err := k.st.Write().Exec(`DELETE FROM files WHERE version_id = ?`, versionID); err != nil {
		k.t.Fatal(err)
	}
	if _, err := k.st.Write().Exec(`INSERT INTO files (version_id, path, size, release_name, score, imported_at) VALUES (?, '/new.mkv', 1, ?, 0, '2026-10-17T13:00:00Z')`, versionID, release); err != nil {
		k.t.Fatal(err)
	}
}

func TestAReportedFileIsBlocklistedAndAnotherReleaseIsGrabbedAtOnce(t *testing.T) {
	k := newKestrel(t)
	filled(t, k, nil, "1080p")
	k.publish(paddingtonOld)
	k.publish(paddingtonHD)
	tr := silo.NewTracker(silo.Options{})

	res := create(t, tr, k, paddingtonIssue("ref-1", "1080p"))

	if res.Outcome != "created" || res.Status != "open" || res.ExternalId == "" {
		t.Fatalf("CreateIssue = %+v, want created and open", res)
	}
	if got := k.blocklisted(); !slices.Equal(got, []string{paddingtonOld}) {
		t.Errorf("Blocklist = %v, want the reported file's release", got)
	}
	if !k.grabbed(paddingtonHD) {
		t.Fatalf("%s was not grabbed, though it scores below the reported file", paddingtonHD)
	}
	if st := state(t, tr, k, res.ExternalId); st.Outcome != "found" || st.Status != "open" || st.Note == "" {
		t.Errorf("state = %+v, want open with Kestrel's note", st)
	}

	again := create(t, tr, k, paddingtonIssue("ref-1", "1080p"))
	if again.Outcome != "found" || again.ExternalId != res.ExternalId {
		t.Errorf("a repeated CreateIssue = %+v, want found with %s", again, res.ExternalId)
	}
	if got := k.blocklisted(); len(got) != 1 {
		t.Errorf("Blocklist after the repeat = %v, want nothing more", got)
	}
}

func TestAReportIsResolvedOnceANewFileIsInAndReopeningItReplacesThatOneToo(t *testing.T) {
	k := newKestrel(t)
	versions := filled(t, k, nil, "1080p")
	tr := silo.NewTracker(silo.Options{})
	id := create(t, tr, k, paddingtonIssue("ref-1", "")).ExternalId

	k.replaceFile(versions["standard"], paddingtonHD)

	if st := state(t, tr, k, id); st.Outcome != "found" || st.Status != "resolved" || st.Note != "Replaced with "+paddingtonHD+"." {
		t.Fatalf("state after the new file = %+v, want resolved, naming the new release", st)
	}
	if res := setStatus(t, tr, k, id, "open"); res.Outcome != "done" || res.Status != "open" {
		t.Fatalf("reopen = %+v", res)
	}
	if got := k.blocklisted(); !slices.Equal(got, []string{paddingtonOld, paddingtonHD}) {
		t.Errorf("Blocklist after the reopen = %v, want the new file's release added", got)
	}
	if st := state(t, tr, k, id); st.Status != "open" {
		t.Errorf("state after the reopen = %+v, want open", st)
	}
}

func TestClosingAReportInSiloStopsTheReplacement(t *testing.T) {
	k := newKestrel(t)
	filled(t, k, nil, "1080p")
	tr := silo.NewTracker(silo.Options{})
	id := create(t, tr, k, paddingtonIssue("ref-1", "")).ExternalId

	if res := setStatus(t, tr, k, id, "resolved"); res.Outcome != "done" || res.Status != "resolved" {
		t.Fatalf("close = %+v", res)
	}

	if st := state(t, tr, k, id); st.Status != "resolved" {
		t.Errorf("state = %+v, want resolved", st)
	}
	var title struct {
		Versions []struct {
			Reports *[]any `json:"reports"`
		} `json:"versions"`
	}
	k.get("/titles/1", &title)
	if len(title.Versions) == 0 || title.Versions[0].Reports != nil {
		t.Errorf("the Title page still shows an open Report: %+v", title)
	}
	if got := k.blocklisted(); len(got) != 1 {
		t.Errorf("Blocklist = %v, want the entry kept", got)
	}
}

func TestA2160pReportReplacesTheFileOfThe4KVersion(t *testing.T) {
	k := newKestrel(t)
	versions := filled(t, k, map[string][2]int{"4k": {3840, 2160}}, "1080p", "2160p")
	tr := silo.NewTracker(silo.Options{})

	id := create(t, tr, k, paddingtonIssue("ref-1", "2160p")).ExternalId

	var list struct {
		Items []struct {
			Slot      string `json:"slot"`
			VersionID int64  `json:"version_id"`
		} `json:"items"`
	}
	k.get("/reports?id="+id, &list)
	if len(list.Items) != 1 || list.Items[0].Slot != "4k" || list.Items[0].VersionID != versions["4k"] {
		t.Errorf("reports = %+v, want the 4K Version", list.Items)
	}
}

func TestAReportKestrelCannotActOnIsAnUnsupportedTarget(t *testing.T) {
	k := newKestrel(t)
	filled(t, k, nil, "1080p", "2160p") // two Versions with 1080p files
	tr := silo.NewTracker(silo.Options{})
	series := paddingtonIssue("ref-series", "")
	series.TargetKind = "series"
	unknown := paddingtonIssue("ref-unknown", "")
	unknown.Ids = map[string]string{"tmdb": "999999"}

	for name, issue := range map[string]*pluginv1.TrackerIssue{
		"a whole series":        series,
		"a title Kestrel lacks": unknown,
		"two Versions alike":    paddingtonIssue("ref-two", ""),
	} {
		if res := create(t, tr, k, issue); res.Outcome != "unsupported_target" || res.Message == "" {
			t.Errorf("%s: CreateIssue = %+v, want unsupported_target with a reason", name, res)
		}
	}
	if got := k.blocklisted(); len(got) != 0 {
		t.Errorf("Blocklist = %v, want nothing blocked", got)
	}
}

func TestFindIssueFindsOnlyAReportFiledForTheReference(t *testing.T) {
	k := newKestrel(t)
	filled(t, k, nil, "1080p")
	tr := silo.NewTracker(silo.Options{})
	find := func(ref string) *pluginv1.FindTrackerIssueResponse {
		res, err := tr.FindIssue(context.Background(), &pluginv1.FindTrackerIssueRequest{CapabilityId: "kestrel-reports", Connection: trackerConn(k), Issue: paddingtonIssue(ref, "")})
		if err != nil {
			t.Fatal(err)
		}
		return res
	}

	if res := find("ref-1"); res.Outcome != "not_found" {
		t.Errorf("before the create: %+v, want not_found", res)
	}
	id := create(t, tr, k, paddingtonIssue("ref-1", "")).ExternalId
	if res := find("ref-1"); res.Outcome != "found" || res.ExternalId != id || res.Status != "open" {
		t.Errorf("after the create: %+v, want found with %s", res, id)
	}
}

func TestAReportGoneWithItsVersionIsMissing(t *testing.T) {
	k := newKestrel(t)
	versions := filled(t, k, nil, "1080p")
	tr := silo.NewTracker(silo.Options{})
	id := create(t, tr, k, paddingtonIssue("ref-1", "")).ExternalId

	if _, err := k.st.Write().Exec(`DELETE FROM versions WHERE id = ?`, versions["standard"]); err != nil {
		t.Fatal(err)
	}

	if st := state(t, tr, k, id); st.Outcome != "missing" {
		t.Errorf("state = %+v, want missing", st)
	}
	if res := setStatus(t, tr, k, id, "resolved"); res.Outcome != "missing" {
		t.Errorf("SetIssueStatus = %+v, want missing", res)
	}
}

func TestTheManifestDeclaresAnIssueTrackerForFileProblems(t *testing.T) {
	m, err := manifest.Load(silo.ManifestJSON())
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range m.GetCapabilities() {
		if c.GetType() != "issue_tracker.v1" {
			continue
		}
		if got := c.GetIssueTracker().GetCategories(); !slices.Equal(got, []string{"video", "audio", "subtitles", "version"}) {
			t.Errorf("categories = %v", got)
		}
		return
	}
	t.Fatal("no issue_tracker.v1 capability")
}

func TestValidateNamesKestrelsAddressAsTheTrackerNamespace(t *testing.T) {
	tr := silo.NewTracker(silo.Options{})
	res, err := tr.Validate(context.Background(), &pluginv1.ValidateTrackerConnectionRequest{
		Connection: &pluginv1.TrackerConnection{BaseUrl: "http://Kestrel.example.com:8080/", ApiKey: "k"},
	})
	if err != nil || res.TrackerNamespace != "http://kestrel.example.com:8080" || res.FormError != "" {
		t.Errorf("Validate = %+v, %v", res, err)
	}
}
